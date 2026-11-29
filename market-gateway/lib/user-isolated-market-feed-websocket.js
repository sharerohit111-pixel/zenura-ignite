"use strict";

const { WebSocketServer, WebSocket } = require("ws");
const { userBrokerFeedsEnabled } = require("./user-broker-feed-gate");

const DEFAULT_PATH = "/market-feed/ws";
const MAX_CONNECTIONS = 1000;

function createUserIsolatedMarketFeedWebSocketProxy({
  server,
  ticketStore,
  fanout,
  eventBridge = null,
  providerStreamBridge = null,
  allowedOrigins,
  isEnabled = () => userBrokerFeedsEnabled(process.env),
  path = DEFAULT_PATH,
  maxConnections = MAX_CONNECTIONS,
  logger = () => {},
} = {}) {
  if (!server || typeof server.on !== "function" ||
      !ticketStore || typeof ticketStore.consume !== "function" ||
      !fanout || typeof fanout.subscribe !== "function" ||
      (eventBridge !== null && (!eventBridge || typeof eventBridge.acquire !== "function")) ||
      (providerStreamBridge !== null && (!providerStreamBridge || typeof providerStreamBridge.openStream !== "function")) ||
      !Array.isArray(allowedOrigins) || !allowedOrigins.length ||
      allowedOrigins.some(origin => typeof origin !== "string" || !/^https:\/\//.test(origin)) ||
      typeof isEnabled !== "function" ||
      typeof path !== "string" || !path.startsWith("/") ||
      !Number.isSafeInteger(maxConnections) || maxConnections < 1 || maxConnections > MAX_CONNECTIONS ||
      typeof logger !== "function") {
    throw new TypeError("User-isolated WebSocket proxy dependencies or bounds are invalid.");
  }

  const origins = new Set(allowedOrigins);
  const active = new Map();
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
    handleProtocols(protocols) {
      return protocols.has("s-trade.v1") ? "s-trade.v1" : false;
    },
  });
  let closed = false;

  function reject(socket, status, reason) {
    if (socket.destroyed) return;
    const body = reason + "\n";
    socket.end("HTTP/1.1 " + status + " " + reason + "\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: " +
      Buffer.byteLength(body) + "\r\nCache-Control: no-store\r\n\r\n" + body);
  }

  function ticketProtocol(request) {
    const values = String(request.headers["sec-websocket-protocol"] || "")
      .split(",").map(value => value.trim()).filter(Boolean);
    if (!values.includes("s-trade.v1")) return null;
    const candidate = values.find(value => value.startsWith("ticket."));
    if (!candidate) return null;
    const token = candidate.slice("ticket.".length);
    return /^[a-f0-9]{64}$/i.test(token) ? token : null;
  }

  async function handleUpgrade(request, socket, head) {
    let url;
    try { url = new URL(request.url, "https://gateway.invalid"); }
    catch (_) { return; }
    if (url.pathname !== path) return;
    if (closed || !isEnabled()) return reject(socket, 503, "Broker feeds are disabled");
    if (!origins.has(request.headers.origin)) return reject(socket, 403, "Origin not allowed");
    const token = ticketProtocol(request);
    if (!token) return reject(socket, 401, "A one-time market-feed ticket is required");
    const ticket = await ticketStore.consume(token);
    if (!ticket || !ticket.userId || !ticket.tenantId ||
        !Array.isArray(ticket.instruments) || !ticket.instruments.length) {
      return reject(socket, 401, "Market-feed ticket is invalid or expired");
    }
    const principalKey = JSON.stringify([ticket.userId, ticket.tenantId, ticket.providerId]);
    if (active.has(principalKey)) return reject(socket, 429, "A provider feed is already active for this account");
    if (active.size >= maxConnections) return reject(socket, 503, "Market-feed capacity reached");

    wss.handleUpgrade(request, socket, head, ws => {
      active.set(principalKey, ws);
      wss.emit("connection", ws, request, ticket, principalKey);
    });
  }

  wss.on("connection", (ws, _request, ticket, principalKey) => {
    let subscription = null;
    let eventBridgeLease = null;
    let eventBridgePromise = null;
    let providerStreamLease = null;
    let providerStreamPromise = null;
    let closedConnection = false;
    const cleanup = () => {
      if (closedConnection) return;
      closedConnection = true;
      if (subscription) subscription.unsubscribe();
      if (eventBridgeLease) {
        const lease = eventBridgeLease;
        eventBridgeLease = null;
        Promise.resolve(lease.release()).catch(() => {});
      } else if (eventBridgePromise) {
        eventBridgePromise.then(lease => lease.release()).catch(() => {});
        eventBridgePromise = null;
      }
      if (providerStreamLease) {
        const lease = providerStreamLease;
        providerStreamLease = null;
        Promise.resolve(lease.close()).catch(() => {});
      } else if (providerStreamPromise) {
        providerStreamPromise.then(lease => lease.close()).catch(() => {});
        providerStreamPromise = null;
      }
      if (active.get(principalKey) === ws) active.delete(principalKey);
    };
    ws.on("close", cleanup);
    ws.on("error", error => {
      try { logger("market_feed_websocket_error", { code: error?.code || "socket_error" }); } catch (_) {}
      cleanup();
    });
    ws.on("message", data => {
      if (closedConnection) return;
      let message;
      try { message = JSON.parse(data.toString("utf8")); } catch (_) {
        ws.close(1008, "Only ping messages are accepted");
        return;
      }
      if (!message || message.type !== "ping" || Object.keys(message).some(key => key !== "type")) {
        ws.close(1008, "Only ping messages are accepted");
        return;
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "pong" }));
    });

    Promise.resolve().then(async () => {
      subscription = await fanout.subscribe({
        credential: Object.freeze({ userId: ticket.userId, tenantId: ticket.tenantId, providerId: ticket.providerId }),
        instruments: ticket.instruments,
        send: async event => {
          if (closedConnection || ws.readyState !== WebSocket.OPEN) return;
          if (!event || event.userId !== ticket.userId || event.tenantId !== ticket.tenantId ||
              event.providerId !== ticket.providerId || !ticket.instruments.includes(event.instrumentId)) return;
          const payload = JSON.stringify({ type: "market", provider: ticket.providerId, data: event });
          if (Buffer.byteLength(payload, "utf8") > 64 * 1024) {
            ws.close(1009, "Market event exceeds the message limit");
            cleanup();
            return;
          }
          ws.send(payload);
        },
      });
      if (eventBridge) {
        eventBridgePromise = eventBridge.acquire(ticket.instruments);
        const lease = await eventBridgePromise;
        eventBridgePromise = null;
        if (closedConnection || ws.readyState !== WebSocket.OPEN) {
          await lease.release();
          subscription.unsubscribe();
          return;
        }
        eventBridgeLease = lease;
      }
      if (closedConnection || ws.readyState !== WebSocket.OPEN) {
        subscription.unsubscribe();
        if (eventBridgeLease) {
          await eventBridgeLease.release();
          eventBridgeLease = null;
        }
        return;
      }
      if (providerStreamBridge) {
        providerStreamPromise = providerStreamBridge.openStream({
          principal: Object.freeze({ userId: ticket.userId, tenantId: ticket.tenantId, providerId: ticket.providerId }),
          ticket,
        });
        const lease = await providerStreamPromise;
        providerStreamPromise = null;
        if (!lease || typeof lease.close !== "function") {
          throw new TypeError("Provider stream bridge must return close().");
        }
        if (closedConnection || ws.readyState !== WebSocket.OPEN) {
          await lease.close();
          subscription.unsubscribe();
          if (eventBridgeLease) await eventBridgeLease.release();
          eventBridgeLease = null;
          return;
        }
        providerStreamLease = lease;
      }
      ws.send(JSON.stringify({
        type: "status", connected: true, provider: ticket.providerId,
        instruments: ticket.instruments.length, expiresAtMs: ticket.expiresAtMs,
      }));
    }).catch(error => {
      try { logger("market_feed_websocket_subscription_denied", { code: error?.code || "subscription_denied" }); } catch (_) {}
      if (ws.readyState === WebSocket.OPEN) ws.close(1008, "Market-feed subscription was denied");
      cleanup();
    });
  });

  server.on("upgrade", handleUpgrade);

  function close() {
    if (closed) return false;
    closed = true;
    server.removeListener("upgrade", handleUpgrade);
    for (const ws of active.values()) {
      try { ws.terminate(); } catch (_) {}
    }
    active.clear();
    wss.close();
    return true;
  }

  function getStatus() {
    return Object.freeze({ closed, connectionCount: active.size, maxConnections, path });
  }

  return Object.freeze({ close, getStatus });
}

module.exports = { DEFAULT_PATH, MAX_CONNECTIONS, createUserIsolatedMarketFeedWebSocketProxy };

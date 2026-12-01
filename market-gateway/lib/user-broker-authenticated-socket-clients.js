"use strict";

const WebSocket = require("ws");
const { decryptUpstoxToken } = require("./upstox-token-crypto");

function fail(provider, message, status = 502) {
  throw Object.assign(new Error(message), { status, code: provider + "_stream_failed" });
}
function requiredString(value, name) {
  if (typeof value !== "string" || !value.trim() || value.length > 16384 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new TypeError(name + " is invalid.");
  }
  return value;
}
async function loadConnection({ serviceDb, userId, brokerName, now = () => Date.now() }) {
  if (!serviceDb || typeof serviceDb.from !== "function" ||
      typeof userId !== "string" || !userId.trim() || typeof now !== "function") throw new TypeError("A user-scoped broker connection lookup and clock are required.");
  const { data, error } = await serviceDb.from("broker_connections")
    .select("connection_status,access_token_ciphertext,token_expires_at,provider_account_ref")
    .eq("user_id", userId).eq("broker_name", brokerName).maybeSingle();
  if (error) throw Object.assign(new Error("Broker session lookup failed."), { status: 503 });
  const expiry = data?.token_expires_at ? Date.parse(data.token_expires_at) : 0;
  const encryptedToken = data?.access_token_ciphertext;
  const hasEncryptedTokenEnvelope = !!encryptedToken && typeof encryptedToken === "object" &&
    !Array.isArray(encryptedToken) && encryptedToken.v === 1 &&
    typeof encryptedToken.iv === "string" && typeof encryptedToken.tag === "string" &&
    typeof encryptedToken.data === "string";
  if (data?.connection_status !== "connected" || !Number.isFinite(expiry) || expiry <= now() ||
      !hasEncryptedTokenEnvelope) {
    fail(brokerName === "angel_one" ? "angelone" : "fyers", "The authenticated user's broker session is unavailable.", 403);
  }
  return data;
}
function makeSocket({ WebSocketImpl, url, headers, subscribe, decode, provider, timeoutMs = 10000 }) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocketImpl(url, { headers });
    let ready = false, closed = false, timer;
    const listeners = new Set();
    const cleanup = () => { if (timer) clearTimeout(timer); timer = null; };
    const failReady = error => { if (!ready) { cleanup(); try { socket.terminate?.(); } catch {} reject(error); } };
    timer = setTimeout(() => failReady(Object.assign(new Error(provider + " socket timed out."), { code: provider + "_stream_timeout" })), timeoutMs);
    timer.unref?.();
    socket.on("open", async () => {
      try { await subscribe(socket); ready = true; cleanup(); resolve(Object.freeze({
        subscribe(listener) {
          if (closed || typeof listener !== "function") throw new TypeError("An active stream listener is required.");
          listeners.add(listener);
          return Object.freeze({ unsubscribe: () => listeners.delete(listener) });
        },
        async close() {
          if (closed) return false;
          closed = true; cleanup(); listeners.clear();
          await new Promise(done => {
            if (socket.readyState === WebSocketImpl.CLOSED) return done();
            socket.once("close", done);
            try { socket.close(); } catch { done(); }
            const force = setTimeout(() => { try { socket.terminate?.(); } catch {} done(); }, 1500);
            force.unref?.();
          });
          return true;
        },
      })); } catch (error) { failReady(error); }
    });
    socket.on("message", (data, isBinary) => {
      if (!ready || closed) return;
      try {
        const events = decode(data, isBinary);
        for (const event of events || []) for (const listener of [...listeners]) {
          try { listener(event); } catch {}
        }
      } catch (error) {
        for (const listener of [...listeners]) { try { listener(null, error); } catch {} }
      }
    });
    socket.on("error", error => {
      if (!ready) failReady(error);
      else for (const listener of [...listeners]) { try { listener(null, error); } catch {} }
    });
    socket.on("close", () => { closed = true; cleanup(); listeners.clear(); if (!ready) failReady(Object.assign(new Error(provider + " socket closed before subscribing."), { code: provider + "_stream_closed" })); });
  });
}

function createFyersAuthenticatedSocketClient({
  serviceDb, encryptionKey, clientId, WebSocketImpl = WebSocket, now = () => Date.now(),
} = {}) {
  if (!serviceDb || !encryptionKey || !clientId || typeof WebSocketImpl !== "function") {
    throw new TypeError("FYERS socket client requires user-scoped storage, encryption key and app ID.");
  }
  async function openStream({ userId, nativeInstrument, instrumentId, exchange, entitlementReference } = {}) {
    requiredString(userId, "userId");
    if (!nativeInstrument || nativeInstrument.providerId !== "fyers" ||
        typeof nativeInstrument.symbol !== "string" || nativeInstrument.symbol !== nativeInstrument.providerSymbol ||
        typeof instrumentId !== "string" || !["NSE", "BSE"].includes(exchange) ||
        typeof entitlementReference !== "string" || !entitlementReference.trim()) throw new TypeError("A canonical FYERS instrument is required.");
    const row = await loadConnection({ serviceDb, userId, brokerName: "fyers", now });
    let token = decryptUpstoxToken(row.access_token_ciphertext, encryptionKey);
    try {
      requiredString(token, "FYERS access token");
      const accessToken = clientId + ":" + token;
      return await makeSocket({
        WebSocketImpl,
        url: "wss://socket.fyers.in/hsm/v1-5/prod?access_token=" + encodeURIComponent(accessToken),
        provider: "fyers",
        subscribe: socket => new Promise((resolve, reject) => socket.send(JSON.stringify({
          type: "symbolUpdate", symbol: nativeInstrument.symbol,
        }), error => error ? reject(error) : resolve())),
        decode: (data, isBinary) => {
          if (isBinary) return [];
          const payload = JSON.parse(Buffer.from(data).toString("utf8"));
          const symbol = payload.symbol || payload.n;
          if (symbol !== nativeInstrument.symbol) return [];
          const price = Number(payload.ltp ?? payload.lp);
          const timestamp = Number(payload.timestamp ?? payload.tt);
          const timestampMs = timestamp < 1e12 ? timestamp * 1000 : timestamp;
          const lastPricePaise = Math.round(price * 100);
          if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(lastPricePaise) ||
              !Number.isFinite(timestampMs) || timestampMs > now() || now() - timestampMs > 15000) return [];
          return [{
            providerId: "fyers", instrumentId, exchange, lastPricePaise,
            receivedAtMs: now(), exchangeTimestampMs: timestampMs, lastTradeTimestampMs: timestampMs,
            sourceSequence: ["fyers", nativeInstrument.symbol, timestampMs, lastPricePaise].join(":"),
            entitlementReference, attribution: { displayName: "FYERS" },
          }];
        },
      });
    } finally { token = ""; }
  }
  return Object.freeze({ providerId: "fyers", openStream });
}

function createAngelOneAuthenticatedSocketClient({
  serviceDb, encryptionKey, apiKey, WebSocketImpl = WebSocket, now = () => Date.now(),
} = {}) {
  if (!serviceDb || !encryptionKey || !apiKey || typeof WebSocketImpl !== "function") {
    throw new TypeError("Angel One socket client requires user-scoped storage, encryption key and API key.");
  }
  async function openStream({ userId, nativeInstrument, instrumentId, exchange, entitlementReference } = {}) {
    requiredString(userId, "userId");
    if (!nativeInstrument || nativeInstrument.providerId !== "angelone" ||
        typeof nativeInstrument.symbolToken !== "string" || !/^\d+$/.test(nativeInstrument.symbolToken) ||
        !Number.isInteger(nativeInstrument.exchangeType) || nativeInstrument.exchangeType < 1 || nativeInstrument.exchangeType > 5 ||
        typeof instrumentId !== "string" || !["NSE", "BSE"].includes(exchange) ||
        typeof entitlementReference !== "string" || !entitlementReference.trim()) throw new TypeError("A canonical Angel One instrument is required.");
    const row = await loadConnection({ serviceDb, userId, brokerName: "angel_one", now });
    let session;
    try { session = JSON.parse(decryptUpstoxToken(row.access_token_ciphertext, encryptionKey)); }
    catch (_) { fail("angelone", "The user's encrypted Angel One session could not be decrypted.", 403); }
    try {
      const jwtToken = requiredString(session?.jwtToken, "Angel One JWT");
      const feedToken = requiredString(session?.feedToken, "Angel One feed token");
      const clientCode = requiredString(row.provider_account_ref, "Angel One client code");
      return await makeSocket({
        WebSocketImpl,
        url: "wss://smartapisocket.angelone.in/smart-stream",
        provider: "angelone",
        headers: {
          Authorization: "Bearer " + jwtToken,
          "x-api-key": apiKey,
          "x-client-code": clientCode,
          "x-feed-token": feedToken,
        },
        subscribe: socket => new Promise((resolve, reject) => socket.send(JSON.stringify({
          action: 1,
          params: { mode: 1, tokenList: [{ exchangeType: nativeInstrument.exchangeType, tokens: [nativeInstrument.symbolToken] }] },
        }), error => error ? reject(error) : resolve())),
        decode: (data, isBinary) => {
          if (!isBinary) return [];
          const bytes = Buffer.from(data);
          // SmartAPI LTP mode packet: exchange type, token, sequence, exchange time, LTP.
          if (bytes.length < 51 || bytes.readUInt8(1) !== nativeInstrument.exchangeType) return [];
          const token = bytes.subarray(2, 27).toString("utf8").replace(/\0+$/, "");
          if (token !== nativeInstrument.symbolToken) return [];
          const exchangeTimestampMs = Number(bytes.readBigUInt64LE(35));
          const lastPricePaise = Number(bytes.readBigUInt64LE(43));
          if (!Number.isSafeInteger(exchangeTimestampMs) || exchangeTimestampMs <= 0 ||
              exchangeTimestampMs > now() || now() - exchangeTimestampMs > 15000 ||
              !Number.isSafeInteger(lastPricePaise) || lastPricePaise <= 0) return [];
          return [{
            providerId: "angelone", instrumentId, exchange, lastPricePaise,
            receivedAtMs: now(), exchangeTimestampMs, lastTradeTimestampMs: exchangeTimestampMs,
            sourceSequence: ["angelone", token, bytes.readBigUInt64LE(27).toString(), exchangeTimestampMs, lastPricePaise].join(":"),
            entitlementReference, attribution: { displayName: "Angel One" },
          }];
        },
      });
    } finally {
      if (session && typeof session === "object") { session.jwtToken = ""; session.refreshToken = ""; session.feedToken = ""; }
    }
  }
  return Object.freeze({ providerId: "angelone", openStream });
}

function createUserBrokerSocketBridgeAdapters({ clients, resolveInstrument }) {
  if (!clients || typeof resolveInstrument !== "function") throw new TypeError("Broker socket clients and instrument resolver are required.");
  return Object.freeze(Object.fromEntries(["fyers", "angelone"].map(providerId => {
    const client = clients[providerId];
    if (!client || typeof client.openStream !== "function") throw new TypeError("Missing " + providerId + " socket client.");
    return [providerId, Object.freeze({
      providerId,
      async getHealth() { return Object.freeze({ healthy: true }); },
      async openStream(args = {}) {
        const userId = args.userId || args.principal?.userId;
        const nativeInstrument = await resolveInstrument({ ...args, providerId });
        const stream = await client.openStream({
          userId, nativeInstrument, instrumentId: args.instrumentId,
          exchange: args.exchange, entitlementReference: args.entitlementReference,
        });
        if (!stream || typeof stream.close !== "function" || typeof stream.subscribe !== "function") {
          try { await stream?.close?.(); } catch {}
          fail(providerId, "Broker socket returned an invalid stream handle.");
        }
        return Object.freeze({
          providerId, instrumentId: args.instrumentId, exchange: args.exchange,
          entitlementReference: args.entitlementReference,
          attribution: Object.freeze({ displayName: providerId === "fyers" ? "FYERS" : "Angel One" }),
          stream,
        });
      },
    })];
  })));
}

module.exports = {
  createFyersAuthenticatedSocketClient,
  createAngelOneAuthenticatedSocketClient,
  createUserBrokerSocketBridgeAdapters,
  loadConnection,
};

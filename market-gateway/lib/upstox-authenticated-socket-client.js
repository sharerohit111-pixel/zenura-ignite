"use strict";

const WebSocket = require("ws");
const { validateUpstoxFeedUrl } = require("./upstox-feed-url");
const { sendUpstoxSubscription } = require("./upstox-subscription");
const { decodeAndNormalizeUpstoxFeedResponse } = require("./upstox-feed-decoder");

function fail(message, status = 502) {
  throw Object.assign(new Error(message), { status, code: "upstox_stream_failed" });
}

function createUpstoxAuthenticatedSocketClient({
  getAccessToken,
  fetchProvider = fetch,
  readProviderJson = async response => response.json(),
  FeedResponse,
  WebSocketImpl = WebSocket,
  now = () => Date.now(),
  maxAgeMs = 15000,
  connectionTimeoutMs = 10000,
} = {}) {
  if (typeof getAccessToken !== "function" || typeof fetchProvider !== "function" ||
      typeof readProviderJson !== "function" || !FeedResponse ||
      typeof WebSocketImpl !== "function" || typeof now !== "function" ||
      !Number.isSafeInteger(connectionTimeoutMs) || connectionTimeoutMs < 1000 ||
      connectionTimeoutMs > 30000) {
    throw new TypeError("Upstox authenticated socket client dependencies are invalid.");
  }

  async function openStream({ userId, nativeInstrument, instrumentId, exchange, entitlementReference } = {}) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 160 ||
        !nativeInstrument || nativeInstrument.providerId !== "upstox" ||
        typeof nativeInstrument.instrumentKey !== "string" || !nativeInstrument.instrumentKey.trim() ||
        nativeInstrument.instrumentKey !== nativeInstrument.providerInstrumentKey ||
        typeof instrumentId !== "string" || !instrumentId.trim() ||
        !["NSE", "BSE"].includes(exchange) ||
        typeof entitlementReference !== "string" || !entitlementReference.trim()) {
      throw new TypeError("A verified user and canonical Upstox instrument are required.");
    }

    // getAccessToken must resolve the encrypted credential for this exact user ID.
    const accessToken = await getAccessToken(userId);
    if (typeof accessToken !== "string" || !accessToken.trim()) fail("The user's Upstox access token is unavailable.", 403);
    const authorization = await fetchProvider(
      "https://api.upstox.com/v3/feed/market-data-feed/authorize",
      { headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" } },
    );
    if (!authorization.ok) fail("Upstox feed authorization was rejected.", authorization.status);
    const payload = await readProviderJson(authorization);
    const feedUrl = validateUpstoxFeedUrl(payload?.data?.authorized_redirect_uri);
    const instrumentMap = new Map([[nativeInstrument.instrumentKey, {
      nativeInstrumentKey: nativeInstrument.instrumentKey,
      instrumentId,
      exchange,
      entitlementReference,
    }]]);

    const socket = new WebSocketImpl(feedUrl);
    let closed = false;
    let opened = false;
    let timeout;
    const listeners = new Set();
    let resolveReady;
    let rejectReady;
    const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    const cleanup = () => { if (timeout) clearTimeout(timeout); timeout = null; };
    timeout = setTimeout(() => {
      if (!opened) {
        cleanup();
        rejectReady(Object.assign(new Error("Upstox WebSocket connection timed out."), { code: "upstox_stream_timeout" }));
        try { socket.terminate?.(); } catch {}
      }
    }, connectionTimeoutMs);
    timeout.unref?.();

    socket.on("open", async () => {
      if (closed) return;
      try {
        await sendUpstoxSubscription(socket, {
          mode: "full",
          instrumentKeys: [nativeInstrument.instrumentKey],
        });
        opened = true;
        cleanup();
        resolveReady();
      } catch (error) {
        cleanup();
        rejectReady(error);
        try { socket.close(); } catch {}
      }
    });
    socket.on("message", (data, isBinary) => {
      if (closed || !isBinary) return;
      try {
        const snapshots = decodeAndNormalizeUpstoxFeedResponse(FeedResponse, Buffer.from(data), {
          instrumentMap,
          now: now(),
          maxAgeMs,
        });
        for (const snapshot of snapshots) {
          for (const listener of [...listeners]) {
            try { listener(snapshot); } catch {}
          }
        }
      } catch (error) {
        for (const listener of [...listeners]) {
          try { listener(null, error); } catch {}
        }
      }
    });
    socket.on("error", error => {
      if (!opened) rejectReady(error);
      for (const listener of [...listeners]) {
        try { listener(null, error); } catch {}
      }
    });
    socket.on("close", () => {
      closed = true;
      cleanup();
      if (!opened) rejectReady(Object.assign(new Error("Upstox closed the feed before subscription."), { code: "upstox_stream_closed" }));
      listeners.clear();
    });

    try {
      await ready;
    } catch (error) {
      cleanup();
      try { socket.terminate?.(); } catch {}
      throw error;
    }

    return Object.freeze({
      subscribe(listener) {
        if (closed || typeof listener !== "function") throw new TypeError("An active stream and listener are required.");
        listeners.add(listener);
        return Object.freeze({ unsubscribe: () => listeners.delete(listener) });
      },
      async close() {
        if (closed) return false;
        closed = true;
        cleanup();
        listeners.clear();
        await new Promise(resolve => {
          if (socket.readyState === WebSocketImpl.CLOSED) return resolve();
          socket.once("close", resolve);
          try { socket.close(); } catch { resolve(); }
          const force = setTimeout(() => {
            try { socket.terminate?.(); } catch {}
            resolve();
          }, 1500);
          force.unref?.();
        });
        return true;
      },
    });
  }

  return Object.freeze({ providerId: "upstox", openStream });
}

function createUpstoxSocketBridgeAdapter({ client, resolveInstrument } = {}) {
  if (!client || typeof client.openStream !== "function" ||
      typeof resolveInstrument !== "function") {
    throw new TypeError("Upstox bridge adapter requires a socket client and canonical instrument resolver.");
  }
  return Object.freeze({
    providerId: "upstox",
    async getHealth() { return Object.freeze({ healthy: true }); },
    async openStream(args = {}) {
      const userId = args.userId || args.principal?.userId;
      const nativeInstrument = await resolveInstrument(args);
      const stream = await client.openStream({
        userId,
        nativeInstrument,
        instrumentId: args.instrumentId,
        exchange: args.exchange,
        entitlementReference: args.entitlementReference,
      });
      if (!stream || typeof stream.close !== "function" || typeof stream.subscribe !== "function") {
        try { await stream?.close?.(); } catch {}
        fail("Upstox socket client returned an invalid stream handle.");
      }
      return Object.freeze({
        providerId: "upstox",
        instrumentId: args.instrumentId,
        exchange: args.exchange,
        entitlementReference: args.entitlementReference,
        attribution: Object.freeze({ displayName: "Upstox" }),
        stream,
      });
    },
  });
}

module.exports = { createUpstoxAuthenticatedSocketClient, createUpstoxSocketBridgeAdapter };

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createCentralMarketFeed, createUserBrokerSessionEntitlementResolver } = require("../lib/central-market-feed");
const { createCentralFeedProviderBridge } = require("../lib/central-feed-provider-bridge");
const {
  createFyersAuthenticatedSocketClient,
  createAngelOneAuthenticatedSocketClient,
  createUserBrokerSocketBridgeAdapters,
} = require("../lib/user-broker-authenticated-socket-clients");
const { encryptUpstoxToken } = require("../lib/upstox-token-crypto");

const NOW = Date.parse("2026-12-01T10:00:00Z");
const KEY = Buffer.alloc(32, 11).toString("base64");

class FakeWebSocket extends EventEmitter {
  static CLOSED = 3;
  static instances = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.readyState = 1;
    this.sent = [];
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.emit("open"));
  }
  send(value, callback) { this.sent.push(value); callback?.(null); }
  close() { this.readyState = FakeWebSocket.CLOSED; this.emit("close"); }
  terminate() { this.readyState = FakeWebSocket.CLOSED; this.emit("close"); }
}

function makeServiceDb(rows) {
  return {
    from(table) {
      assert.equal(table, "broker_connections");
      const filters = [];
      return {
        select() { return this; },
        eq(column, value) { filters.push([column, value]); return this; },
        async maybeSingle() {
          const userId = filters.find(([key]) => key === "user_id")?.[1];
          const brokerName = filters.find(([key]) => key === "broker_name")?.[1];
          return { data: rows[userId + ":" + brokerName] || null, error: null };
        },
      };
    },
  };
}

function makeConnection(token, providerAccountRef = "provider-account") {
  return {
    connection_status: "connected",
    access_token_ciphertext: encryptUpstoxToken(token, KEY),
    token_expires_at: new Date(NOW + 60_000).toISOString(),
    provider_account_ref: providerAccountRef,
  };
}

function makeFeed({ providerId = "fyers", userId = "user-1", serviceDb, clientId = "fyers-app" }) {
  const instrumentId = "EQ:NSE:SBIN";
  const exchange = "NSE";
  const entitlementResolver = createUserBrokerSessionEntitlementResolver({
    serviceDb,
    env: { ENABLE_USER_BROKER_FEEDS: "true" },
    clock: () => NOW,
  });
  const fyersClient = createFyersAuthenticatedSocketClient({
    serviceDb, encryptionKey: KEY, clientId, WebSocketImpl: FakeWebSocket, now: () => NOW,
  });
  const angelOneClient = createAngelOneAuthenticatedSocketClient({
    serviceDb, encryptionKey: KEY, apiKey: "angel-api", WebSocketImpl: FakeWebSocket, now: () => NOW,
  });
  const adapters = createUserBrokerSocketBridgeAdapters({
    clients: { fyers: fyersClient, angelone: angelOneClient },
    resolveInstrument: async args => args.providerId === "fyers"
      ? { providerId: "fyers", symbol: "NSE:SBIN-EQ", providerSymbol: "NSE:SBIN-EQ" }
      : { providerId: "angelone", symbolToken: "3045", exchangeType: 1 },
  });
  const published = [];
  const bridge = createCentralFeedProviderBridge({
    adapter: adapters[providerId],
    attachStream: async ({ stream, onEvent, onError }) => {
      const subscription = stream.subscribe((event, error) => error ? onError(error) : onEvent(event));
      return { async close() { subscription.unsubscribe(); } };
    },
  });
  const feed = createCentralMarketFeed({
    provider: bridge,
    principal: { userId, tenantId: userId },
    instruments: [{ instrumentId, exchange }],
    entitlementMode: "per_user_broker_session",
    resolveUserBrokerSessionEntitlement: entitlementResolver,
    transport: { async publish(channel, event) { published.push({ channel, event }); } },
    clock: () => NOW,
  });
  return { feed, published };
}

test("authenticated FYERS socket event traverses bridge, per-user entitlement and central-feed transport", async () => {
  FakeWebSocket.instances = [];
  const serviceDb = makeServiceDb({
    "user-1:fyers": makeConnection("fyers-secret"),
    "user-1:angel_one": makeConnection(JSON.stringify({ jwtToken: "jwt", feedToken: "feed" }), "angel-client"),
  });
  const h = makeFeed({ serviceDb });
  assert.equal(await h.feed.start(), true);
  assert.equal(FakeWebSocket.instances.length, 1);
  const socket = FakeWebSocket.instances[0];
  assert.deepEqual(JSON.parse(socket.sent[0]), { type: "symbolUpdate", symbol: "NSE:SBIN-EQ" });

  socket.emit("message", Buffer.from(JSON.stringify({
    symbol: "NSE:SBIN-EQ", ltp: 123.45, timestamp: NOW / 1000,
  })), false);
  for (let i = 0; i < 20 && h.published.length === 0; i++) await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.published.length, 1);
  assert.equal(h.published[0].channel, "s-trade:market-data:EQ%3ANSE%3ASBIN");
  assert.equal(h.published[0].event.lastPricePaise, 12345);
  assert.equal(h.published[0].event.providerId, "fyers");
  assert.equal(h.published[0].event.userId, "user-1");
  assert.equal(h.published[0].event.tenantId, "user-1");
  assert.match(h.published[0].event.entitlementReference, /^broker-session:/);
  assert.equal("rightsApprovalReference" in h.published[0].event, false);
  assert.equal(await h.feed.stop(), true);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
});

test("authenticated Angel One binary tick traverses bridge, entitlement and central-feed transport", async () => {
  FakeWebSocket.instances = [];
  const serviceDb = makeServiceDb({
    "user-1:angel_one": makeConnection(JSON.stringify({
      jwtToken: "angel-jwt", feedToken: "angel-feed", refreshToken: "refresh",
    }), "angel-client"),
  });
  const h = makeFeed({ providerId: "angelone", serviceDb });
  assert.equal(await h.feed.start(), true);
  assert.equal(FakeWebSocket.instances.length, 1);
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.url, "wss://smartapisocket.angelone.in/smart-stream");
  assert.equal(socket.options.headers.Authorization, "Bearer angel-jwt");
  assert.equal(socket.options.headers["x-api-key"], "angel-api");
  assert.equal(socket.options.headers["x-client-code"], "angel-client");
  assert.equal(socket.options.headers["x-feed-token"], "angel-feed");
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    action: 1, params: { mode: 1, tokenList: [{ exchangeType: 1, tokens: ["3045"] }] },
  });

  const packet = Buffer.alloc(51);
  packet.writeUInt8(1, 1);
  packet.write("3045", 2, "ascii");
  packet.writeBigUInt64LE(77n, 27);
  packet.writeBigUInt64LE(BigInt(NOW), 35);
  packet.writeBigUInt64LE(98765n, 43);
  socket.emit("message", packet, true);
  for (let i = 0; i < 20 && h.published.length === 0; i++) await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.published.length, 1);
  assert.equal(h.published[0].event.providerId, "angelone");
  assert.equal(h.published[0].event.lastPricePaise, 98765);
  assert.equal(h.published[0].event.userId, "user-1");
  assert.match(h.published[0].event.entitlementReference, /^broker-session:/);
  assert.equal(await h.feed.stop(), true);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
});
test("authenticated broker feed cannot start for another user's disconnected session", async () => {
  FakeWebSocket.instances = [];
  const serviceDb = makeServiceDb({ "user-1:fyers": makeConnection("fyers-secret") });
  const h = makeFeed({ serviceDb, userId: "user-2" });
  await assert.rejects(h.feed.start(), { code: "market_data_entitlement_denied" });
  assert.equal(FakeWebSocket.instances.length, 0);
  assert.equal(h.published.length, 0);
});

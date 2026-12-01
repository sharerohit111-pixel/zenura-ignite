"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadConnection } = require("../lib/user-broker-authenticated-socket-clients");

function makeDb(row, error = null) {
  const filters = [];
  return {
    filters,
    from(table) {
      assert.equal(table, "broker_connections");
      return {
        select(columns) {
          assert.equal(columns, "connection_status,access_token_ciphertext,token_expires_at,provider_account_ref");
          return this;
        },
        eq(column, value) { filters.push([column, value]); return this; },
        async maybeSingle() { return { data: row, error }; },
      };
    },
  };
}

const validEnvelope = Object.freeze({
  v: 1, iv: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", data: "AQ==",
});

test("loadConnection accepts the AES-GCM object envelope persisted by broker OAuth", async () => {
  const row = {
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    provider_account_ref: "account-1",
  };
  const db = makeDb(row);
  const fixedNow = Date.parse("2026-12-01T00:00:00Z");
  row.token_expires_at = new Date(fixedNow + 60_000).toISOString();
  assert.equal(await loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow }), row);
  assert.deepEqual(db.filters, [["user_id", "user-1"], ["broker_name", "fyers"]]);
});

test("loadConnection rejects malformed or legacy plaintext ciphertext values", async () => {
  for (const value of ["plaintext-token", {}, { v: 2, iv: "a", tag: "b", data: "c" },
    { v: 1, iv: "a", tag: "b", data: "c" }]) {
    const db = makeDb({
      connection_status: "connected",
      access_token_ciphertext: value,
      token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    await assert.rejects(
      loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers" }),
      error => error.status === 403,
    );
  }
});

test("loadConnection rejects expired sessions and database lookup errors", async () => {
  const expiredDb = makeDb({
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(Date.now() - 1).toISOString(),
  });
  await assert.rejects(
    loadConnection({ serviceDb: expiredDb, userId: "user-1", brokerName: "fyers" }),
    error => error.status === 403,
  );
  await assert.rejects(
    loadConnection({ serviceDb: makeDb(null, new Error("db unavailable")), userId: "user-1", brokerName: "fyers" }),
    error => error.status === 503,
  );
});


test("loadConnection evaluates token expiry against the injected clock", async () => {
  const fixedNow = Date.parse("2026-12-01T00:00:00Z");
  const row = {
    connection_status: "connected",
    access_token_ciphertext: validEnvelope,
    token_expires_at: new Date(fixedNow + 1).toISOString(),
  };
  const db = makeDb(row);
  await assert.rejects(
    loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow + 1 }),
    error => error.status === 403,
  );
  assert.equal(
    await loadConnection({ serviceDb: db, userId: "user-1", brokerName: "fyers", now: () => fixedNow }),
    row,
  );
});


const { EventEmitter } = require("node:events");
const {
  createFyersAuthenticatedSocketClient,
  createAngelOneAuthenticatedSocketClient,
} = require("../lib/user-broker-authenticated-socket-clients");
const { encryptUpstoxToken } = require("../lib/upstox-token-crypto");

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const FIXED_NOW = Date.parse("2026-12-01T00:00:00Z");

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
  send(value, callback) {
    this.sent.push(value);
    callback?.(null);
  }
  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close");
  }
  terminate() {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close");
  }
}

function connectedDb({ brokerName, token, providerAccountRef = "account-1" }) {
  return makeDb({
    connection_status: "connected",
    access_token_ciphertext: encryptUpstoxToken(token, ENCRYPTION_KEY),
    token_expires_at: new Date(FIXED_NOW + 60_000).toISOString(),
    provider_account_ref: providerAccountRef,
  });
}

test("FYERS authenticated socket decrypts the user session and subscribes with its injected clock", async () => {
  FakeWebSocket.instances = [];
  const client = createFyersAuthenticatedSocketClient({
    serviceDb: connectedDb({ brokerName: "fyers", token: "fyers-access-token" }),
    encryptionKey: ENCRYPTION_KEY,
    clientId: "fyers-client-id",
    WebSocketImpl: FakeWebSocket,
    now: () => FIXED_NOW,
  });
  const stream = await client.openStream({
    userId: "user-1",
    nativeInstrument: { providerId: "fyers", symbol: "NSE:SBIN-EQ", providerSymbol: "NSE:SBIN-EQ" },
    instrumentId: "SBIN",
    exchange: "NSE",
    entitlementReference: "broker-session:fyers-1",
  });
  const socket = FakeWebSocket.instances[0];
  assert.match(socket.url, /fyers-client-id%3Afyers-access-token/);
  assert.deepEqual(JSON.parse(socket.sent[0]), { type: "symbolUpdate", symbol: "NSE:SBIN-EQ" });
  assert.equal(await stream.close(), true);
});

test("Angel One authenticated socket decrypts JWT/feed-token session and sends token subscription", async () => {
  FakeWebSocket.instances = [];
  const client = createAngelOneAuthenticatedSocketClient({
    serviceDb: connectedDb({
      brokerName: "angel_one",
      token: JSON.stringify({ jwtToken: "angel-jwt", feedToken: "angel-feed", refreshToken: "refresh" }),
      providerAccountRef: "angel-client-code",
    }),
    encryptionKey: ENCRYPTION_KEY,
    apiKey: "angel-api-key",
    WebSocketImpl: FakeWebSocket,
    now: () => FIXED_NOW,
  });
  const stream = await client.openStream({
    userId: "user-1",
    nativeInstrument: { providerId: "angelone", symbolToken: "3045", exchangeType: 1 },
    instrumentId: "SBIN",
    exchange: "NSE",
    entitlementReference: "broker-session:angel-1",
  });
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.options.headers.Authorization, "Bearer angel-jwt");
  assert.equal(socket.options.headers["x-api-key"], "angel-api-key");
  assert.equal(socket.options.headers["x-client-code"], "angel-client-code");
  assert.equal(socket.options.headers["x-feed-token"], "angel-feed");
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    action: 1,
    params: { mode: 1, tokenList: [{ exchangeType: 1, tokens: ["3045"] }] },
  });
  assert.equal(await stream.close(), true);
});

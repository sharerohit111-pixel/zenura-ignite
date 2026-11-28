"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const { createAngelOneRouter } = require("../lib/angel-one-smartapi");
const { encryptUpstoxToken, decryptUpstoxToken } = require("../lib/upstox-token-crypto");

const KEY = crypto.randomBytes(32).toString("base64");

async function withServer(router, run) {
  const app = express();
  app.use(express.json());
  app.use("/angel-one", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try { await run("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function createHarness({ connected = true, expiresAt = new Date(Date.now() + 60_000).toISOString(),
  providerLogout = { ok: true, payload: { status: true } }, lookupError = null, clearError = null } = {}) {
  const calls = { provider: [], updates: [] };
  const bundle = { jwtToken: "session-jwt-secret", refreshToken: "session-refresh-secret", feedToken: "session-feed-secret" };
  const row = {
    connection_status: connected ? "connected" : "disconnected",
    token_expires_at: expiresAt,
    last_authenticated_at: new Date().toISOString(),
    provider_account_ref: "CLIENT123",
    access_token_ciphertext: encryptUpstoxToken(JSON.stringify(bundle), KEY)
  };
  const serviceDb = {
    from(table) {
      assert.equal(table, "broker_connections");
      const query = { operation: "select", filters: {} };
      query.select = function () { this.operation = "select"; return this; };
      query.update = function (value) { this.operation = "update"; this.value = value; calls.updates.push(value); return this; };
      query.eq = function (field, value) { this.filters[field] = value; return this; };
      query.maybeSingle = async function () {
        if (this.operation === "update") return { data: null, error: clearError };
        return { data: lookupError ? null : row, error: lookupError };
      };
      query.then = function (resolve, reject) {
        if (this.operation !== "update") return Promise.resolve({ data: row, error: null }).then(resolve, reject);
        if (!clearError) Object.assign(row, this.value);
        return Promise.resolve({ data: null, error: clearError }).then(resolve, reject);
      };
      return query;
    }
  };
  const router = createAngelOneRouter({
    auth: async () => ({ user: { id: "user-1", emailConfirmedAt: new Date().toISOString() } }),
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.provider.push({ url, options, rowStatusAtCall: row.connection_status });
      return { ok: providerLogout.ok, status: providerLogout.ok ? 200 : 503 };
    },
    readProviderJson: async () => providerLogout.payload,
    encryptionKey: KEY,
    apiKey: "test-api-key",
    clientLocalIp: "192.0.2.10",
    clientPublicIp: "198.51.100.10",
    macAddress: "AA:BB:CC:DD:EE:FF",
    sourceId: "WEB",
    logger: { error() {} }
  });
  return { router, calls, row, bundle };
}

test("Angel One HTTP connection status returns only a live connection summary", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/connection");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const body = await response.json();
    assert.equal(body.connected, true);
    assert.equal(body.status, "connected");
    assert.equal(body.account, "CLIENT123");
    assert.equal(body.refreshAvailable, true);
    assert.ok(body.expiresAt > Date.now());
    assert.doesNotMatch(JSON.stringify(body), /session-(?:jwt|refresh|feed)-secret/);
  });
});

test("Angel One HTTP status treats an expired session as disconnected without exposing account", async () => {
  const h = createHarness({ expiresAt: new Date(Date.now() - 1000).toISOString() });
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/connection");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.connected, false);
    assert.equal(body.status, "connected");
    assert.equal(body.expiresAt, null);
    assert.equal(body.account, null);
  });
});

test("Angel One HTTP disconnect clears encrypted session before provider logout", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/connection", { method: "DELETE" });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { disconnected: true, providerRevocation: "confirmed" });
    assert.equal(h.calls.updates.length, 1);
    assert.equal(h.calls.updates[0].connection_status, "disconnected");
    assert.equal(h.calls.updates[0].access_token_ciphertext, null);
    assert.equal(h.calls.updates[0].refresh_token_ciphertext, null);
    assert.equal(h.calls.updates[0].token_expires_at, null);
    assert.equal(h.calls.updates[0].refresh_token_expires_at, null);
    assert.equal(h.calls.provider.length, 1);
    assert.equal(h.calls.provider[0].rowStatusAtCall, "disconnected");
    assert.match(h.calls.provider[0].url, /\/logout$/);
    assert.equal(h.calls.provider[0].options.headers.Authorization, "Bearer session-jwt-secret");
    assert.equal(h.calls.provider[0].options.headers["x-feed-token"], "session-feed-secret");
    assert.deepEqual(JSON.parse(h.calls.provider[0].options.body), { clientcode: "CLIENT123" });
    assert.doesNotMatch(JSON.stringify(await response.clone().json()), /session-(?:jwt|refresh|feed)-secret/);
  });
});

test("Angel One HTTP disconnect remains locally disconnected when provider logout fails", async () => {
  const h = createHarness({ providerLogout: { ok: false, payload: { status: false, message: "unavailable" } } });
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/connection", { method: "DELETE" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { disconnected: true, providerRevocation: "unconfirmed" });
    assert.equal(h.row.connection_status, "disconnected");
    assert.equal(h.row.access_token_ciphertext, null);
    assert.equal(h.calls.provider.length, 1);
  });
});

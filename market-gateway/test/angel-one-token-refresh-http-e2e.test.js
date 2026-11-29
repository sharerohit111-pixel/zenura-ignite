"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const { createAngelOneRefreshRouter } = require("../lib/angel-one-token-refresh");
const { decryptUpstoxToken } = require("../lib/upstox-token-crypto");

const KEY = crypto.randomBytes(32).toString("base64");

async function withServer(router, run) {
  const app = express();
  app.use("/angel-one", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    await run("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function createHarness({ providerStatus = 200, providerPayload, saveConflict = false } = {}) {
  const calls = { fetch: [], updates: [] };
  const oldBundle = { jwtToken: "old-jwt-secret", refreshToken: "old-refresh-secret", feedToken: "old-feed-secret" };
  const oldCiphertext = require("../lib/upstox-token-crypto").encryptUpstoxToken(JSON.stringify(oldBundle), KEY);
  const row = {
    connection_status: "connected",
    access_token_ciphertext: oldCiphertext,
    token_expires_at: new Date(Date.now() - 1000).toISOString(),
    provider_account_ref: "CLIENT-123"
  };
  const payload = providerPayload || { status: true, data: {
    jwtToken: "rotated-jwt-secret", refreshToken: "rotated-refresh-secret", feedToken: "rotated-feed-secret"
  }};
  const serviceDb = {
    from(table) {
      assert.equal(table, "broker_connections");
      return {
        select() { return this; },
        update(value) { calls.updates.push(value); this.updateValue = value; return this; },
        eq(field, value) {
          if (!this.filters) this.filters = {};
          this.filters[field] = value;
          return this;
        },
        async maybeSingle() {
          if (this.updateValue) return { data: saveConflict ? null : { user_id: "user-1" }, error: null };
          return { data: row, error: null };
        }
      };
    }
  };
  const router = createAngelOneRefreshRouter({
    auth: async () => ({ user: { id: "user-1" } }),
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.fetch.push({ url, options });
      return { ok: providerStatus, status: providerStatus };
    },
    readProviderJson: async () => payload,
    encryptionKey: KEY,
    apiKey: "test-api-key",
    clientLocalIp: "192.0.2.10",
    clientPublicIp: "198.51.100.10",
    macAddress: "AA:BB:CC:DD:EE:FF",
    sourceId: "WEB",
    logger: { warn() {}, error() {} }
  });
  return { router, calls, oldCiphertext, payload };
}

test("Angel One HTTP refresh rotates all encrypted session tokens with compare-and-swap", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/refresh", { method: "POST" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.refreshed, true);
    assert.equal(body.connected, true);
    assert.ok(body.expiresAt > Date.now());
    assert.equal(h.calls.fetch.length, 1);
    assert.match(h.calls.fetch[0].url, /generateTokens$/);
    assert.equal(h.calls.fetch[0].options.headers.Authorization, "Bearer old-jwt-secret");
    assert.deepEqual(JSON.parse(h.calls.fetch[0].options.body), { refreshToken: "old-refresh-secret" });
    assert.equal(h.calls.updates.length, 1);
    const update = h.calls.updates[0];
    assert.notEqual(update.access_token_ciphertext, h.oldCiphertext);
    assert.equal(update.connection_status, "connected");
    assert.equal(update.token_expires_at, new Date(body.expiresAt).toISOString());
    assert.deepEqual(JSON.parse(decryptUpstoxToken(update.access_token_ciphertext, KEY)), {
      jwtToken: "rotated-jwt-secret",
      refreshToken: "rotated-refresh-secret",
      feedToken: "rotated-feed-secret"
    });
    assert.equal(h.payload.data.jwtToken, "");
    assert.equal(h.payload.data.refreshToken, "");
    assert.equal(h.payload.data.feedToken, "");
    assert.doesNotMatch(JSON.stringify(body), /rotated-(?:jwt|refresh|feed)-secret/);
  });
});

test("Angel One HTTP refresh rejects a stale concurrent rotation without overwriting the winner", async () => {
  const h = createHarness({ saveConflict: true });
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/refresh", { method: "POST" });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.match(body.error, /session changed during refresh/i);
    assert.equal(h.calls.fetch.length, 1);
    assert.equal(h.calls.updates.length, 1);
    assert.equal(h.calls.updates[0].access_token_ciphertext === h.oldCiphertext, false);
  });
});

test("Angel One HTTP refresh maps provider rejection to reconnect-safe response without persisting", async () => {
  const h = createHarness({ providerStatus: 401, providerPayload: { status: false, errorcode: "AG8001", message: "expired" } });
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/angel-one/refresh", { method: "POST" });
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.match(body.error, /Reconnect your account/i);
    assert.equal(h.calls.fetch.length, 1);
    assert.equal(h.calls.updates.length, 0);
  });
});

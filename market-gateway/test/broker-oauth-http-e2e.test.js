"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const { createFyersOAuthRouter, nextFyersTokenExpiry } = require("../lib/fyers-oauth");
const { nextUpstoxTokenExpiry } = require("../../functions/lib/upstox-token-expiry");
const { nextAngelOneSessionExpiry } = require("../lib/angel-one-smartapi");

async function withServer(router, run) {
  const app = express();
  app.use(express.json());
  app.use("/fyers", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  try {
    await run("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function createHarness({ providerFailure = false } = {}) {
  const calls = { rpc: [], provider: [], saved: [] };
  const tokenPayload = {
    s: "ok", code: 200, access_token: "fyers-access-secret",
    refresh_token: "fyers-refresh-secret"
  };
  let consumed = false;
  const serviceDb = {
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      if (name === "begin_broker_oauth_state") {
        calls.stateHash = args.p_state_hash;
        return { data: true, error: null };
      }
      if (name === "consume_broker_oauth_state") {
        if (consumed || args.p_state_hash !== calls.stateHash || args.p_broker_name !== "fyers") {
          return { data: [], error: null };
        }
        consumed = true;
        return { data: [{ user_id: "user-1" }], error: null };
      }
      throw new Error("Unexpected RPC " + name);
    },
    from(table) {
      assert.equal(table, "broker_connections");
      return {
        upsert: async (row, options) => {
          calls.saved.push({ row, options });
          return { error: null };
        }
      };
    }
  };
  const router = createFyersOAuthRouter({
    auth: async () => ({ user: { id: "user-1", emailConfirmedAt: "2026-01-01T00:00:00Z" } }),
    serviceDb,
    fetchProvider: async (url, options) => {
      calls.provider.push({ url, options });
      if (providerFailure) throw new Error("provider network failure");
      return { ok: true, status: 200 };
    },
    readProviderJson: async () => tokenPayload,
    appRedirectUri: "https://zenuraignite.com/markets/stocks/",
    clientId: "test-client", clientSecret: "test-client-secret",
    redirectUri: "https://gateway.example/fyers/oauth/callback",
    encryptionKey: crypto.randomBytes(32).toString("base64"),
    logger: { error() {} }
  });
  return { router, calls, tokenPayload };
}

test("FYERS HTTP OAuth flow persists encrypted credentials and rejects callback replay", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const start = await fetch(origin + "/fyers/oauth/start", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
    });
    assert.equal(start.status, 200);
    assert.equal(start.headers.get("cache-control"), "no-store");
    const { authorizationUrl } = await start.json();
    const authorize = new URL(authorizationUrl);
    assert.equal(authorize.origin, "https://api-t1.fyers.in");
    assert.equal(authorize.searchParams.get("redirect_uri"), "https://gateway.example/fyers/oauth/callback");
    const state = authorize.searchParams.get("state");
    assert.match(state, /^[a-f0-9]{64}$/);
    assert.equal(h.calls.stateHash, crypto.createHash("sha256").update(state).digest("hex"));

    const callbackUrl = origin + "/fyers/oauth/callback?" + new URLSearchParams({
      auth_code: "single-use-code", state
    });
    const callback = await fetch(callbackUrl, { redirect: "manual" });
    assert.equal(callback.status, 303);
    const location = new URL(callback.headers.get("location"));
    assert.equal(location.origin, "https://zenuraignite.com");
    assert.equal(location.searchParams.get("fyers"), "connected");
    assert.equal(callback.headers.get("cache-control"), "no-store");
    assert.equal(callback.headers.get("referrer-policy"), "no-referrer");

    assert.equal(h.calls.provider.length, 1);
    assert.equal(h.calls.saved.length, 1);
    const saved = h.calls.saved[0].row;
    assert.equal(saved.user_id, "user-1");
    assert.equal(saved.broker_name, "fyers");
    assert.notEqual(saved.access_token_ciphertext, "fyers-access-secret");
    assert.notEqual(saved.refresh_token_ciphertext, "fyers-refresh-secret");
    assert.ok(Date.parse(saved.refresh_token_expires_at) > Date.now());
    assert.equal(h.tokenPayload.access_token, "");
    assert.equal(h.tokenPayload.refresh_token, "");

    // Replaying the same callback cannot exchange the authorization code again.
    const replay = await fetch(callbackUrl, { redirect: "manual" });
    assert.equal(replay.status, 303);
    assert.equal(new URL(replay.headers.get("location")).searchParams.get("fyers"), "error");
    assert.equal(h.calls.provider.length, 1);
    assert.equal(h.calls.saved.length, 1);
  });
});

test("FYERS callback never accepts a caller-controlled redirect target", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const response = await fetch(origin + "/fyers/oauth/callback?" + new URLSearchParams({
      auth_code: "code", state: "a".repeat(64), redirect: "https://attacker.example/"
    }), { redirect: "manual" });
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")).origin, "https://zenuraignite.com");
    assert.equal(h.calls.provider.length, 0);
  });
});

test("FYERS provider network failure returns a fixed safe redirect and never persists credentials", async () => {
  const h = createHarness({ providerFailure: true });
  await withServer(h.router, async origin => {
    const start = await fetch(origin + "/fyers/oauth/start", { method: "POST" });
    const { authorizationUrl } = await start.json();
    const state = new URL(authorizationUrl).searchParams.get("state");
    const response = await fetch(origin + "/fyers/oauth/callback?" + new URLSearchParams({
      auth_code: "code", state
    }), { redirect: "manual" });
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("fyers"), "error");
    assert.equal(h.calls.saved.length, 0);
  });
});

test("provider expiry boundaries are calculated independently in India time", () => {
  const upstoxIssue = Date.parse("2026-11-29T00:00:00.000Z");
  const fyersIssue = Date.parse("2026-11-29T00:00:00.000Z");
  const angelIssue = Date.parse("2026-11-29T00:00:00.000Z");
  assert.equal(new Date(nextUpstoxTokenExpiry(upstoxIssue)).toISOString(), "2026-11-29T22:00:00.000Z");
  assert.equal(nextFyersTokenExpiry(fyersIssue).toISOString(), "2026-11-29T01:00:00.000Z");
  assert.equal(nextAngelOneSessionExpiry(angelIssue).toISOString(), "2026-11-29T18:30:00.000Z");
});

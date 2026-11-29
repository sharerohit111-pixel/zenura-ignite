"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const { createUpstoxOAuthRouter } = require("../lib/upstox-oauth-router");
const { encryptUpstoxToken, decryptUpstoxToken } = require("../lib/upstox-token-crypto");
const { isUsableUpstoxOAuthCallback } = require("../../functions/lib/upstox-oauth-callback-input");
const { isUsableUpstoxTokenResponse } = require("../../functions/lib/upstox-token-response");
const { nextUpstoxTokenExpiry } = require("../../functions/lib/upstox-token-expiry");

const KEY = crypto.randomBytes(32).toString("base64");
const USER_ID = "11111111-2222-4333-8444-555555555555";
const APP_REDIRECT = "https://zenuraignite.com/markets/stocks/";

async function withServer(router, run) {
  const app = express();
  app.use("/upstox", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try { await run("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function createHarness({ confirmed = true, providerOk = true, saved = true } = {}) {
  const calls = { rpc: [], provider: [] };
  let consumed = false;
  let storedStateHash = null;
  let savedArgs = null;
  const payload = providerOk
    ? { access_token: "upstox-access-secret", token_type: "Bearer", scope: ["orders", "market_data"] }
    : { error: "invalid_grant", access_token: "should-be-cleared" };
  const serviceDb = {
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      if (name === "begin_upstox_oauth") {
        storedStateHash = args.p_state_hash;
        return { data: true, error: null };
      }
      if (name === "consume_upstox_oauth_state") {
        if (consumed || args.p_state_hash !== storedStateHash) return { data: null, error: null };
        consumed = true;
        return { data: { user_id: USER_ID, connection_generation: 7 }, error: null };
      }
      if (name === "save_upstox_connection") {
        savedArgs = args;
        return { data: saved, error: null };
      }
      throw new Error("Unexpected RPC " + name);
    }
  };
  const router = createUpstoxOAuthRouter({
    auth: async () => ({ user: { id: USER_ID, emailConfirmedAt: confirmed ? "2026-01-01T00:00:00Z" : null } }),
    serviceDb,
    clientId: "test-client-id",
    clientSecret: "test-client-secret",
    providerRedirectUri: "https://gateway.example.test/upstox/oauth/callback",
    appRedirectUri: APP_REDIRECT,
    encryptionKey: KEY,
    fetchProvider: async (url, options) => {
      calls.provider.push({ url, options });
      return { ok: providerOk, status: providerOk ? 200 : 400 };
    },
    readProviderJson: async () => payload,
    isUsableCallback: isUsableUpstoxOAuthCallback,
    isUsableTokenResponse: isUsableUpstoxTokenResponse,
    nextTokenExpiry: nextUpstoxTokenExpiry,
    encryptToken: encryptUpstoxToken,
    sendError: (res, error, fallback) => res.status(Number.isInteger(error.status) ? error.status : 500)
      .json({ error: error.status ? error.message : fallback }),
    logger: { error() {} },
    now: () => Date.parse("2026-11-29T00:00:00.000Z")
  });
  return { router, calls, payload, get savedArgs() { return savedArgs; } };
}

async function startAuthorization(origin) {
  const response = await fetch(origin + "/upstox/oauth/start", { method: "POST" });
  const body = await response.json();
  return { response, body };
}

test("Upstox HTTP OAuth start stores only SHA-256 state and returns a no-store provider URL", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const { response, body } = await startAuthorization(origin);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const authorization = new URL(body.authorizationUrl);
    assert.equal(authorization.origin, "https://api.upstox.com");
    assert.equal(authorization.pathname, "/v2/login/authorization/dialog");
    const state = authorization.searchParams.get("state");
    assert.match(state, /^[a-f0-9]{64}$/);
    const begin = h.calls.rpc.find(call => call.name === "begin_upstox_oauth");
    assert.equal(begin.args.p_state_hash, crypto.createHash("sha256").update(state).digest("hex"));
    assert.notEqual(begin.args.p_state_hash, state);
    assert.equal(Date.parse(begin.args.p_expires_at), begin.args.p_now_ms + 5 * 60 * 1000);
  });
});

test("Upstox HTTP callback consumes state once, exchanges code, and stores only encrypted access token", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const { body } = await startAuthorization(origin);
    const state = new URL(body.authorizationUrl).searchParams.get("state");
    const response = await fetch(origin + "/upstox/oauth/callback?code=provider-code&state=" + state, { redirect: "manual" });
    assert.equal(response.status, 303);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.match(response.headers.get("referrer-policy"), /no-referrer/);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("upstox"), "connected");
    assert.equal(h.calls.provider.length, 1);
    assert.match(h.calls.provider[0].url, /\/v2\/login\/authorization\/token$/);
    const form = new URLSearchParams(h.calls.provider[0].options.body);
    assert.equal(form.get("code"), "provider-code");
    assert.equal(form.get("client_secret"), "test-client-secret");
    assert.equal(h.savedArgs.p_user_id, USER_ID);
    assert.equal(h.savedArgs.p_generation, 7);
    assert.deepEqual(h.savedArgs.p_scopes, ["orders", "market_data"]);
    assert.deepEqual(decryptUpstoxToken(h.savedArgs.p_token_ciphertext, KEY), "upstox-access-secret");
    assert.equal(h.payload.access_token, "");
    assert.doesNotMatch(JSON.stringify(h.savedArgs), /upstox-access-secret/);
    assert.equal(h.calls.rpc.filter(call => call.name === "consume_upstox_oauth_state").length, 1);
  });
});

test("Upstox HTTP callback rejects replay before a second provider exchange", async () => {
  const h = createHarness();
  await withServer(h.router, async origin => {
    const { body } = await startAuthorization(origin);
    const state = new URL(body.authorizationUrl).searchParams.get("state");
    const url = origin + "/upstox/oauth/callback?code=provider-code&state=" + state;
    const first = await fetch(url, { redirect: "manual" });
    const replay = await fetch(url, { redirect: "manual" });
    assert.equal(first.status, 303);
    assert.equal(replay.status, 303);
    assert.equal(new URL(first.headers.get("location")).searchParams.get("upstox"), "connected");
    assert.equal(new URL(replay.headers.get("location")).searchParams.get("upstox"), "error");
    assert.equal(h.calls.provider.length, 1);
    assert.equal(h.calls.rpc.filter(call => call.name === "consume_upstox_oauth_state").length, 2);
  });
});

test("Upstox HTTP callback clears provider token payload on provider failure", async () => {
  const h = createHarness({ providerOk: false });
  await withServer(h.router, async origin => {
    const { body } = await startAuthorization(origin);
    const state = new URL(body.authorizationUrl).searchParams.get("state");
    const response = await fetch(origin + "/upstox/oauth/callback?code=bad-code&state=" + state, { redirect: "manual" });
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("upstox"), "error");
    assert.equal(h.calls.provider.length, 1);
    assert.equal(h.calls.rpc.some(call => call.name === "save_upstox_connection"), false);
    assert.equal(h.payload.access_token, "");
  });
});

test("Upstox HTTP OAuth start rejects an unconfirmed account", async () => {
  const h = createHarness({ confirmed: false });
  await withServer(h.router, async origin => {
    const { response, body } = await startAuthorization(origin);
    assert.equal(response.status, 403);
    assert.equal(body.code, "email_not_confirmed");
    assert.equal(h.calls.rpc.length, 0);
  });
});

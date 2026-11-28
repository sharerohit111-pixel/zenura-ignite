"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isUsableFyersTokenResponse, isUsableFyersRefreshToken, isValidFyersRedirectUri, nextFyersRefreshTokenExpiry, nextFyersTokenExpiry, FYERS_REFRESH_TOKEN_TTL_MS } = require("../lib/fyers-oauth");

test("FYERS token response must be successful and contain a bounded access token", () => {
  assert.equal(isUsableFyersTokenResponse({ s: "ok", code: 200, access_token: "token" }), true);
  assert.equal(isUsableFyersTokenResponse({ s: "error", code: 401, access_token: "token" }), false);
  assert.equal(isUsableFyersTokenResponse({ s: "ok", code: 200, access_token: "" }), false);
  assert.equal(isUsableFyersTokenResponse({ s: "ok", code: 200, access_token: "bad\nvalue" }), false);
  assert.equal(isUsableFyersTokenResponse(null), false);
});

test("FYERS refresh tokens are accepted only as bounded, control-free strings", () => {
  assert.equal(isUsableFyersRefreshToken("refresh-token"), true);
  assert.equal(isUsableFyersRefreshToken(""), false);
  assert.equal(isUsableFyersRefreshToken("bad\nvalue"), false);
  assert.equal(isUsableFyersRefreshToken("r".repeat(16385)), false);
});

test("FYERS access-token expiry is the next 06:30 India-time boundary", () => {
  const before = Date.parse("2026-11-28T00:59:00.000Z");
  const after = Date.parse("2026-11-28T01:01:00.000Z");
  assert.equal(nextFyersTokenExpiry(before).toISOString(), "2026-11-28T01:00:00.000Z");
  assert.equal(nextFyersTokenExpiry(after).toISOString(), "2026-11-29T01:00:00.000Z");
  assert.throws(() => nextFyersTokenExpiry(-1));
});

test("FYERS callback must be an exact clean HTTPS endpoint", () => {
  assert.equal(isValidFyersRedirectUri("https://gateway.example/fyers/oauth/callback"), true);
  assert.equal(isValidFyersRedirectUri("http://gateway.example/fyers/oauth/callback"), false);
  assert.equal(isValidFyersRedirectUri("https://gateway.example/fyers/oauth/callback?next=x"), false);
  assert.equal(isValidFyersRedirectUri("https://gateway.example/nested/fyers/oauth/callback"), false);
  assert.equal(isValidFyersRedirectUri("https://gateway.example/other"), false);
});

test("FYERS OAuth adapter clears the plaintext token response after encryption", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../lib/fyers-oauth.js"), "utf8");
  assert.match(source, /let encryptedAccessToken;[\s\S]*encryptedAccessToken = encryptUpstoxToken\(tokenPayload\.access_token, encryptionKey\)/);
  assert.match(source, /tokenPayload\.access_token = ""/);
  assert.match(source, /if \(!tokenResponse\.ok \|\| !isUsableFyersTokenResponse\(tokenPayload\)\) return finish\(res, "error"\);[\s\S]*encryptedAccessToken = encryptUpstoxToken/);
  assert.match(source, /access_token_ciphertext: encryptedAccessToken/);
  assert.match(source, /refresh_token_ciphertext: encryptedRefreshToken/);
  assert.match(source, /encryptedRefreshToken = encryptUpstoxToken\(tokenPayload\.refresh_token, encryptionKey\)/);
  assert.match(source, /tokenPayload\.refresh_token = ""/);
});

test("FYERS refresh-token expiry is tracked separately from the daily access-token expiry", () => {
  const issuedAt = Date.parse("2026-11-29T00:00:00.000Z");
  assert.equal(nextFyersRefreshTokenExpiry(issuedAt).getTime(), issuedAt + FYERS_REFRESH_TOKEN_TTL_MS);
  assert.equal(FYERS_REFRESH_TOKEN_TTL_MS, 15 * 24 * 60 * 60 * 1000);
  assert.throws(() => nextFyersRefreshTokenExpiry(-1));
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../lib/upstox-oauth-router.js"), "utf8");

test("Upstox OAuth callback clears plaintext access token after success and failure", () => {
  assert.match(source, /let tokenPayload\s*=\s*null/);
  assert.match(source, /tokenPayload\s*=\s*await readProviderJson\(tokenResponse\)/);
  assert.match(source, /finally\s*\{[\s\S]*?tokenPayload\.access_token\s*=\s*""/);
  assert.match(source, /p_token_ciphertext:\s*encryptToken\(tokenPayload\.access_token,\s*encryptionKey\)/);
});

test("Upstox OAuth callback consumes single-use state before exchanging authorization code", () => {
  const consumeIndex = source.indexOf('consume_upstox_oauth_state');
  const exchangeIndex = source.indexOf('https://api.upstox.com/v2/login/authorization/token');
  assert.ok(consumeIndex >= 0, "single-use state RPC must exist");
  assert.ok(exchangeIndex >= 0, "provider token exchange endpoint must exist");
  assert.ok(consumeIndex < exchangeIndex, "state must be consumed before provider token exchange");
});

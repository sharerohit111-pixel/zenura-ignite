"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Upstox OAuth callback clears plaintext access token after success and failure", () => {
  const source = fs.readFileSync(path.join(__dirname, "../supabase-server.js"), "utf8");
  assert.match(source, /let tokenPayload=null;[\s\S]*tokenPayload=await readProviderJson\(tokenResponse\)/);
  assert.match(source, /finally\{\s*\/\/ Provider responses may contain credentials even on error; never retain plaintext\.\s*if\(tokenPayload&&typeof tokenPayload==="object"\)tokenPayload\.access_token="";\s*\}/);
  assert.match(source, /p_token_ciphertext:encryptUpstoxToken\(tokenPayload\.access_token,ENC_KEY\)/);
});

test("Upstox OAuth callback consumes single-use state before exchanging authorization code", () => {
  const source = fs.readFileSync(path.join(__dirname, "../supabase-server.js"), "utf8");
  assert.ok(source.indexOf('consume_upstox_oauth_state') < source.indexOf('https://api.upstox.com/v2/login/authorization/token'));
});

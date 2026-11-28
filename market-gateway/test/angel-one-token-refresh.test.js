"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isValidRefreshResponse, REFRESH_URL } = require("../lib/angel-one-token-refresh");

test("Angel One refresh response requires a complete bounded token bundle", () => {
  assert.equal(isValidRefreshResponse({ status: true, data: {
    jwtToken: "jwt", refreshToken: "refresh", feedToken: "feed"
  } }), true);
  assert.equal(isValidRefreshResponse({ status: true, data: {
    jwtToken: "jwt", refreshToken: "refresh"
  } }), false);
  assert.equal(isValidRefreshResponse({ status: false, data: {
    jwtToken: "jwt", refreshToken: "refresh", feedToken: "feed"
  } }), false);
  assert.equal(isValidRefreshResponse({ status: true, data: {
    jwtToken: "jwt\u0001", refreshToken: "refresh", feedToken: "feed"
  } }), false);
  assert.equal(isValidRefreshResponse({ status: true, data: {
    jwtToken: "j".repeat(16385), refreshToken: "refresh", feedToken: "feed"
  } }), false);
  assert.equal(isValidRefreshResponse(null), false);
});

test("Angel One refresh uses the documented generateTokens endpoint", () => {
  assert.equal(REFRESH_URL,
    "https://apiconnect.angelone.in/rest/auth/angelbroking/jwt/v1/generateTokens");
});

test("Angel One refresh is authenticated, user-scoped and stores only encrypted token bundle", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../lib/angel-one-token-refresh.js"), "utf8");
  assert.match(source, /const \{ user \} = await auth\(req\)/);
  assert.match(source, /\.eq\("user_id", user\.id\)\.eq\("broker_name", "angel_one"\)/);
  assert.match(source, /Authorization: "Bearer " \+ session\.jwtToken/);
  assert.match(source, /net\.isIP\(clientLocalIp\) !== 4/);
  assert.match(source, /connection_status !== "connected"/);
  assert.match(source, /body: JSON\.stringify\(\{ refreshToken: session\.refreshToken \}\)/);
  assert.match(source, /access_token_ciphertext: encryptedBundle/);
  assert.match(source, /\.eq\("access_token_ciphertext", row\.access_token_ciphertext\)/);
  assert.match(source, /if \(!savedRow\) return res\.status\(409\)/);
  assert.match(source, /session\.jwtToken = ""; session\.refreshToken = ""; session\.feedToken = ""/);
  assert.match(source, /payload\.data\.jwtToken = ""; payload\.data\.refreshToken = ""; payload\.data\.feedToken = ""/);
  assert.doesNotMatch(source, /console\.(?:log|info|warn)\([^\\n]*(?:jwtToken|refreshToken|feedToken)/i);
});

test("Angel One refresh returns reconnect guidance when no stored session exists", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../lib/angel-one-token-refresh.js"), "utf8");
  assert.match(source, /No refreshable Angel One session exists\. Reconnect your account\./);
  assert.match(source, /Refreshed Angel One session could not be saved securely\./);
});

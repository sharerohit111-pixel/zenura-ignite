"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const gatewayDir = path.join(__dirname, "..");
const legacy = fs.readFileSync(path.join(gatewayDir, "server.js"), "utf8");
const supabase = fs.readFileSync(path.join(gatewayDir, "supabase-server.js"), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing source section: " + start);
  const to = end ? source.indexOf(end, from + start.length) : source.length;
  assert.notEqual(to, -1, "missing end marker: " + end);
  return source.slice(from, to);
}

test("legacy Firebase gateway applies documentary rights gate to shared token use and instrument cache refresh", () => {
  assert.match(legacy, /require\("\.\/lib\/market-data-rights-gate"\)/);
  assert.match(section(legacy, "const refreshInstrumentCache=", "async function loadProto"), /assertMarketDataRightsApproved\(process\.env\)/);
  assert.match(section(legacy, "function decryptToken(", "async function authenticate"), /assertMarketDataRightsApproved\(process\.env\)/);
});

test("legacy Firebase gateway rechecks rights for instruments, paper orders and live streams", () => {
  assert.match(section(legacy, 'app.get("/instruments"', "// Historical OHLC candles"), /assertMarketDataRightsApproved\(process\.env\)/);
  assert.match(section(legacy, 'app.post("/paper/orders"', 'app.post("/paper/orders/:orderId/cancel"'), /assertMarketDataRightsApproved\(process\.env\)/);
  assert.match(section(legacy, 'app.post("/stream"', "loadProto().then"), /assertMarketDataRightsApproved\(process\.env\)/);
});

test("Supabase BYOK paths use each user's broker session and keep shared-feed gating separate", () => {
  const cache = section(supabase, "const refreshInstrumentCache=", "async function ensureInstrumentCacheAvailable");
  assert.match(cache, /authenticated, user-scoped terminal/);
  assert.doesNotMatch(cache, /assertMarketDataRightsApproved\(process\.env\)/);

  const token = section(supabase, "async function getUpstoxAccessToken", "async function getUpstoxBrokerFeedAccessToken");
  assert.match(token, /getConnection\(userId\)/);
  assert.match(token, /connectionUsable\(connection\)/);
  assert.doesNotMatch(token, /assertMarketDataRightsApproved\(process\.env\)/);

  const quote = section(supabase, "async function getQuote", 'app.use("/fyers"');
  assert.match(quote, /requesting user's own broker token/);
  assert.match(quote, /never cached or redistributed as a shared\/public feed/);
  assert.match(quote, /Authorization:"Bearer "\+accessToken/);
  assert.doesNotMatch(quote, /assertUserBrokerFeedsEnabled\(process\.env\)/);
});

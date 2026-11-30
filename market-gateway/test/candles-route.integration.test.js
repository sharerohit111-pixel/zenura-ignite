"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { encryptUpstoxToken } = require("../lib/upstox-token-crypto");

process.env.SUPABASE_URL = "https://s-trade-candles-route-tests.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
process.env.UPSTOX_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.MARKET_DATA_RIGHTS_APPROVED = "false";
process.env.MARKET_DATA_REGULATORY_APPROVED = "false";

const nativeFetch = global.fetch;
const userId = "11111111-1111-4111-8111-111111111111";
const token = "test-user-upstox-access-token";
const encryptedToken = encryptUpstoxToken(token, process.env.UPSTOX_TOKEN_ENCRYPTION_KEY);
const providerCalls = [];
let providerResponse = null;

global.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input?.url || String(input);
  if (url.startsWith(process.env.SUPABASE_URL + "/auth/v1/user")) {
    return new Response(JSON.stringify({
      id: userId,
      email: "candles-route-test@example.invalid",
      email_confirmed_at: "2026-01-01T00:00:00.000Z"
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith(process.env.SUPABASE_URL + "/rest/v1/upstox_connections")) {
    return new Response(JSON.stringify({
      user_id: userId,
      status: "connected",
      token_ciphertext: encryptedToken,
      token_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.upstox.com/v3/historical-candle/")) {
    providerCalls.push({ url, authorization: new Headers(init.headers).get("authorization") });
    const response = providerResponse || {
      status: 200,
      body: { status: "success", data: { candles: [["2026-11-30T09:15:00+05:30", 100, 105, 99, 103, 10, 1]] } }
    };
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" }
    });
  }
  throw new Error("Unexpected outbound request in candle route integration test: " + url);
};

const { app } = require("../supabase-server");
const server = app.listen(0, "127.0.0.1");
let endpoint;
test.before(async () => {
  await once(server, "listening");
  endpoint = "http://127.0.0.1:" + server.address().port + "/candles";
});

function istToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}

async function requestCandles(query) {
  return nativeFetch(endpoint + "?" + new URLSearchParams(query), {
    headers: { authorization: "Bearer route-test-access-token" }
  });
}

test("GET /candles authenticates the user and requests today's candles from Upstox V3 intraday", async () => {
  providerCalls.length = 0;
  providerResponse = null;
  const response = await requestCandles({
    instrument_key: "NSE_EQ|INE009A01021", unit: "minutes", interval: "1",
    to_date: istToday()
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(providerCalls.length, 1);
  assert.match(providerCalls[0].url, /\/historical-candle\/intraday\//);
  assert.equal(providerCalls[0].authorization, "Bearer " + token);
  assert.equal(body.data.candles.length, 1);
});

test("GET /candles uses the historical endpoint for a completed date", async () => {
  providerCalls.length = 0;
  providerResponse = null;
  const yesterday = new Date(Date.parse(istToday() + "T00:00:00Z") - 86400000)
    .toISOString().slice(0, 10);
  const response = await requestCandles({
    instrument_key: "NSE_EQ|INE009A01021", unit: "minutes", interval: "1",
    to_date: yesterday, from_date: yesterday
  });
  assert.equal(response.status, 200);
  assert.equal(providerCalls.length, 1);
  assert.doesNotMatch(providerCalls[0].url, /\/intraday\//);
  assert.ok(providerCalls[0].url.includes(encodeURIComponent(yesterday)));
});

test("GET /candles combines completed historical candles before today's intraday candles", async () => {
  providerCalls.length = 0;
  const today = istToday();
  const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 86400000)
    .toISOString().slice(0, 10);
  let call = 0;
  providerResponse = null;
  const originalProviderFetch = global.fetch;
  global.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (url.startsWith("https://api.upstox.com/v3/historical-candle/")) {
      providerCalls.push({ url, authorization: new Headers(init.headers).get("authorization") });
      call += 1;
      const candle = call === 1
        ? ["2026-11-29T15:25:00+05:30", 90, 95, 89, 94, 20, 1]
        : ["2026-11-30T09:15:00+05:30", 100, 105, 99, 103, 10, 1];
      return new Response(JSON.stringify({ status: "success", data: { candles: [candle] } }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    return originalProviderFetch(input, init);
  };
  try {
    const response = await requestCandles({
      instrument_key: "NSE_EQ|INE009A01021", unit: "minutes", interval: "1",
      from_date: yesterday, to_date: today
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(providerCalls.length, 2);
    assert.doesNotMatch(providerCalls[0].url, /\/intraday\//);
    assert.match(providerCalls[1].url, /\/intraday\//);
    assert.deepEqual(body.data.candles.map(candle => candle[0]), [
      "2026-11-29T15:25:00+05:30", "2026-11-30T09:15:00+05:30"
    ]);
  } finally {
    global.fetch = originalProviderFetch;
  }
});

test("GET /candles rejects anonymous requests before contacting Upstox", async () => {
  providerCalls.length = 0;
  const response = await nativeFetch(endpoint + "?" + new URLSearchParams({
    instrument_key: "NSE_EQ|INE009A01021", unit: "minutes", interval: "1", to_date: istToday()
  }));
  assert.equal(response.status, 401);
  assert.equal(providerCalls.length, 0);
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  global.fetch = nativeFetch;
});

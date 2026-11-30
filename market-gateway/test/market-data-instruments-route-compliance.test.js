"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");

// Configure a disposable Supabase client before loading the real Express app.
// Its auth transport is stubbed below; no external service or market-data
// provider is contacted by these route tests.
process.env.SUPABASE_URL = "https://s-trade-route-tests.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
process.env.UPSTOX_TOKEN_ENCRYPTION_KEY = "test-only-encryption-key";
process.env.MARKET_DATA_RIGHTS_APPROVED = "false";
process.env.MARKET_DATA_RIGHTS_REFERENCE = "";
process.env.MARKET_DATA_REGULATORY_APPROVED = "false";
process.env.MARKET_DATA_REGULATORY_REFERENCE = "";

const nativeFetch = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url || String(input);
  if (url.startsWith(process.env.SUPABASE_URL + "/auth/v1/user")) {
    return new Response(JSON.stringify({
      id: "11111111-1111-4111-8111-111111111111",
      email: "route-test@example.invalid",
      email_confirmed_at: "2026-01-01T00:00:00.000Z"
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith(process.env.SUPABASE_URL + "/rest/v1/upstox_connections")) {
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith(process.env.SUPABASE_URL + "/rest/v1/paper_watchlists")) {
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error("Unexpected outbound request in BYOK route compliance test: " + url);
};

const { app } = require("../supabase-server");
const server = app.listen(0, "127.0.0.1");
let endpoint;
test.before(async () => {
  await once(server, "listening");
  endpoint = "http://127.0.0.1:" + server.address().port + "/instruments";
});

async function requestInstruments(authenticated, query = "") {
  const headers = authenticated ? { authorization: "Bearer route-test-access-token" } : {};
  return nativeFetch(endpoint + query, { headers });
}

test("GET /instruments rejects anonymous requests before serving instrument data", async () => {
  const response = await requestInstruments(false, "?q=RELIANCE");
  const body = await response.json();
  assert.equal(response.status, 401);
  assert.equal(body.error, "Sign in required");
});

test("GET /instruments requires the authenticated user's own Upstox connection when shared rights flags are absent", async () => {
  process.env.MARKET_DATA_RIGHTS_APPROVED = "false";
  process.env.MARKET_DATA_REGULATORY_APPROVED = "true";

  const response = await requestInstruments(true, "?q=RELIANCE");
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.match(body.error, /Connect your Upstox account/);
});

test("GET /instruments remains BYOK-scoped when separate public-product regulatory clearance is absent", async () => {
  process.env.MARKET_DATA_RIGHTS_APPROVED = "true";
  process.env.MARKET_DATA_RIGHTS_REFERENCE = "provider-agreement-ref";
  process.env.MARKET_DATA_REGULATORY_APPROVED = "false";
  process.env.MARKET_DATA_REGULATORY_REFERENCE = "";

  const response = await requestInstruments(true, "?q=RELIANCE");
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.match(body.error, /Connect your Upstox account/);
});

test("GET /watchlists serves private user data without requiring public market-data approvals", async () => {
  process.env.MARKET_DATA_RIGHTS_APPROVED = "false";
  process.env.MARKET_DATA_REGULATORY_APPROVED = "false";

  const response = await nativeFetch("http://127.0.0.1:" + server.address().port + "/watchlists", {
    headers: { authorization: "Bearer route-test-access-token" }
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.ok(body.watchlists && typeof body.watchlists === "object");
  assert.ok(Object.values(body.watchlists).every(items => Array.isArray(items) && items.length === 0));
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  global.fetch = nativeFetch;
});

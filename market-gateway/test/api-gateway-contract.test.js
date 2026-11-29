"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../supabase-server.js"), "utf8");

test("cash-equity LIMIT cancellation obtains the user-scoped client before ownership lookup", () => {
  const start = source.indexOf('app.post("/paper/orders/:orderId/cancel"');
  const end = source.indexOf('app.post("/paper/protective-orders"', start);
  assert.ok(start >= 0 && end > start, "cash LIMIT cancellation route must exist");
  const route = source.slice(start, end);
  assert.match(route, /const \{user,userDb\}=await auth\(req\)/);
  assert.match(route, /userDb\.from\("paper_orders"\)/);
  assert.doesNotMatch(route, /p_user_id\s*:\s*user\.id/);
});

test("intraday LIMIT submission delegates identity injection to the verified runtime", () => {
  const start = source.indexOf('app.post("/paper/orders"');
  const end = source.indexOf('app.post("/paper/orders/:orderId/cancel"', start);
  assert.ok(start >= 0 && end > start, "cash order route must exist");
  const route = source.slice(start, end);
  assert.match(route, /submit_paper_intraday_limit_order/);
  assert.doesNotMatch(route, /p_user_id\s*:\s*user\.id/);
});

test("intraday LIMIT cancellation delegates identity injection to the verified runtime", () => {
  const start = source.indexOf('app.post("/paper/orders/:orderId/cancel"');
  const end = source.indexOf('app.post("/paper/protective-orders"', start);
  assert.ok(start >= 0 && end > start, "cash LIMIT cancellation route must exist");
  const route = source.slice(start, end);
  assert.match(route, /cancel_paper_intraday_limit_order/);
  assert.doesNotMatch(route, /p_user_id\s*:\s*user\.id/);
});

test("cash order history uses tenant-scoped keyset pagination with a lookahead row", () => {
  const start = source.indexOf('app.get("/paper/orders"');
  const end = source.indexOf('app.get("/paper/portfolio"', start);
  assert.ok(start >= 0 && end > start, "cash order history route must exist");
  const route = source.slice(start, end);
  assert.match(route, /decodeHistoryCursor\(req\.query\.cursor\)/);
  assert.match(route, /\.eq\("user_id",user\.id\)/);
  assert.match(route, /\.order\("created_at",\{ascending:false\}\)\.order\("order_id",\{ascending:false\}\)/);
  assert.match(route, /\.limit\(limit\+1\)/);
  assert.match(route, /hasMore,nextCursor/);
});

for (const [route, next, label] of [
  ['app.get("/paper/protective-orders"', 'app.post("/paper/protective-orders/:orderId/cancel"', "protective"],
  ['app.get("/paper/derivative/limit-orders"', 'app.delete("/paper/derivative/limit-orders/:orderId"', "Options LIMIT"],
  ['app.get("/paper/derivative/orders"', 'app.get("/paper/derivatives/portfolio"', "Options market"],
  ['app.get("/paper/futures/orders"', 'app.get("/paper/futures/portfolio"', "Futures"],
]) {
  test(label + " history uses tenant-scoped keyset pagination", () => {
    const start = source.indexOf(route);
    const end = source.indexOf(next, start);
    assert.ok(start >= 0 && end > start, label + " history route must exist");
    const body = source.slice(start, end);
    assert.match(body, /decodeHistoryCursor\(req\.query\.cursor\)/);
    assert.match(body, /\.eq\("user_id",user\.id\)/);
    assert.match(body, /\.order\("created_at",\{ascending:false\}\)\.order\("order_id",\{ascending:false\}\)/);
    assert.match(body, /\.limit\(limit\+1\)/);
    assert.match(body, /hasMore/);
    assert.match(body, /nextCursor/);
  });
}

test("authenticated gateway requests consume a shared quota after Supabase JWT validation", () => {
  assert.match(source, /const apiRateLimiter=createDistributedApiRateLimiter\(\{serviceDb\}\)/);
  assert.match(source, /const user=await runtime\.authenticateRequest\(req\)/);
  assert.match(source, /await apiRateLimiter\.consume\(user\.id,classifyApiRequest\(req\.method,req\.originalUrl\|\|req\.path\)\)/);
});

test("gateway error responses redact arbitrary internal messages and constrain metadata", () => {
  const start = source.indexOf("function errorStatus(error)");
  const end = source.indexOf("function decryptToken", start);
  assert.ok(start >= 0 && end > start, "central error response helpers must exist");
  const helpers = source.slice(start, end);
  assert.match(helpers, /const body=\{error:status===401\?"Sign in required":fallback\}/);
  assert.doesNotMatch(helpers, /error\.message/);
  assert.match(helpers, /error\.status>=400&&error\.status<=599/);
  assert.match(helpers, /\^\[a-z\]\[a-z0-9_\]\{0,63\}\$/i);
  assert.match(helpers, /Math\.min\(error\.retryAfterSeconds,86400\)/);
});


test("every authenticated async HTTP route uses verified auth and a normalized error boundary", () => {
  const declarations = [...source.matchAll(/^app\\.(get|post|put|delete|patch)\\("([^"]+)".*$/gm)];
  assert.ok(declarations.length >= 30, "expected the complete gateway route inventory");
  for (let index = 0; index < declarations.length; index += 1) {
    const match = declarations[index];
    const route = match[2];
    const start = match.index;
    const end = declarations[index + 1]?.index ?? source.length;
    const body = source.slice(start, end);
    if (route === "/health") continue; // deliberately public liveness endpoint
    if (route === "/upstox/oauth/callback") {
      // OAuth callback is intentionally unauthenticated; its one-time state/nonce
      // validation and fixed redirect result are its authorization boundary.
      assert.match(body, /consumeUpstoxOAuthCallback|consumeOAuthState|stateStore/);
      assert.match(body, /finish\\("error"\\)/);
      continue;
    }
    assert.match(body, /await auth\\(req\\)/, route + " must authenticate and consume the verified-user quota");
    assert.match(body, /sendError\\(res,error,/, route + " must route thrown errors through the redacting response helper");
  }
});

test("central error responses never echo arbitrary exception message or stack values", () => {
  const helperStart = source.indexOf("function sendError(res,error,fallback)");
  const helperEnd = source.indexOf("function decryptToken", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = source.slice(helperStart, helperEnd);
  assert.doesNotMatch(helper, /error\\.(?:message|stack)/);
  assert.match(helper, /status===401\\?"Sign in required":fallback/);
});

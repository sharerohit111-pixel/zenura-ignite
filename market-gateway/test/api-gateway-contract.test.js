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

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sql = fs.readFileSync(path.join(__dirname, "../../supabase/migrations/20261129160000_market_api_distributed_rate_limits.sql"), "utf8");

test("API quota migration creates private policies and user buckets", () => {
  assert.match(sql, /market_api_rate_limit_policies/);
  assert.match(sql, /market_api_rate_limit_buckets/);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /force row level security/i);
  assert.match(sql, /revoke all .* from public, anon, authenticated/i);
});

test("API quota RPC serializes concurrent updates and is service-role only", () => {
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /for update/i);
  assert.match(sql, /consume_market_api_rate_limit/);
  assert.match(sql, /revoke all on function public\.consume_market_api_rate_limit\(uuid,text\) from public,anon,authenticated/i);
  assert.match(sql, /grant execute on function public\.consume_market_api_rate_limit\(uuid,text\) to service_role/i);
});

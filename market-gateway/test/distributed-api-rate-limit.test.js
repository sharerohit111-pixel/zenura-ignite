"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ROUTE_CLASS, classifyApiRequest, createDistributedApiRateLimiter } = require("../lib/distributed-api-rate-limit");
const uid = "8c7b6a5d-4e3f-4210-9a8b-7c6d5e4f3210";

test("classifies expensive, OAuth, write and read routes", () => {
  assert.equal(classifyApiRequest("GET", "/candles"), ROUTE_CLASS.EXPENSIVE);
  assert.equal(classifyApiRequest("POST", "/upstox/oauth/start?return=%2F"), ROUTE_CLASS.OAUTH);
  assert.equal(classifyApiRequest("GET", "/fyers/oauth/callback?code=x"), ROUTE_CLASS.OAUTH);
  assert.equal(classifyApiRequest("POST", "/angel-one/oauth/start"), ROUTE_CLASS.OAUTH);
  assert.equal(classifyApiRequest("POST", "/paper/orders"), ROUTE_CLASS.WRITE);
  assert.equal(classifyApiRequest("GET", "/paper/orders"), ROUTE_CLASS.READ);
});

test("uses the atomic shared quota RPC with verified user identity", async () => {
  let call;
  const limiter = createDistributedApiRateLimiter({ serviceDb: { rpc: async (...args) => {
    call = args; return { data: { allowed: true, retry_after_seconds: 0, remaining: 19 }, error: null };
  } } });
  assert.deepEqual(await limiter.consume(uid, ROUTE_CLASS.WRITE), { remaining: 19 });
  assert.deepEqual(call, ["consume_market_api_rate_limit", { p_user_id: uid, p_route_class: "write" }]);
});

test("rejects over-limit requests with Retry-After seconds", async () => {
  const limiter = createDistributedApiRateLimiter({ serviceDb: { rpc: async () => ({
    data: { allowed: false, retry_after_seconds: 7, remaining: 0 }, error: null,
  }) } });
  await assert.rejects(limiter.consume(uid, ROUTE_CLASS.READ), error =>
    error.status === 429 && error.code === "api_rate_limited" && error.retryAfterSeconds === 7);
});

test("fails closed on missing policy, RPC failure and malformed payload", async () => {
  const unavailable = createDistributedApiRateLimiter({ serviceDb: { rpc: async () => ({ error: { code: "55000" } }) } });
  await assert.rejects(unavailable.consume(uid, ROUTE_CLASS.READ), { status: 503, code: "api_rate_limit_unavailable" });
  const malformed = createDistributedApiRateLimiter({ serviceDb: { rpc: async () => ({ data: { allowed: true } }) } });
  await assert.rejects(malformed.consume(uid, ROUTE_CLASS.READ), { status: 503, code: "api_rate_limit_invalid_response" });
  await assert.rejects(unavailable.consume("bad", ROUTE_CLASS.READ), TypeError);
});

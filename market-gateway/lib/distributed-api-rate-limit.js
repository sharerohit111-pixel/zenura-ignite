"use strict";

const ROUTE_CLASS = Object.freeze({
  READ: "read",
  WRITE: "write",
  EXPENSIVE: "expensive",
  OAUTH: "oauth",
});

function classifyApiRequest(method, path) {
  const verb = String(method || "").toUpperCase();
  const route = String(path || "").split("?")[0];
  if (/^\/(?:upstox|fyers|angel-one)\/oauth\//.test(route)) return ROUTE_CLASS.OAUTH;
  if (/^\/(?:candles|option-chain|watchlist\/quotes|paper\/(?:portfolio|derivatives\/portfolio|futures\/portfolio))$/.test(route)) return ROUTE_CLASS.EXPENSIVE;
  if (["POST", "PUT", "PATCH", "DELETE"].includes(verb)) return ROUTE_CLASS.WRITE;
  return ROUTE_CLASS.READ;
}

function createDistributedApiRateLimiter({ serviceDb }) {
  if (!serviceDb || typeof serviceDb.rpc !== "function") throw new TypeError("A server-only Supabase service client is required.");
  async function consume(userId, routeClass) {
    if (typeof userId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)
        || !Object.values(ROUTE_CLASS).includes(routeClass)) throw new TypeError("API rate-limit request is invalid.");
    let result;
    try {
      result = await serviceDb.rpc("consume_market_api_rate_limit", { p_user_id: userId, p_route_class: routeClass });
    } catch {
      throw Object.assign(new Error("API rate-limit service is unavailable; request rejected."), { status: 503, code: "api_rate_limit_unavailable" });
    }
    if (result?.error) throw Object.assign(new Error("API rate-limit policy is unavailable; request rejected."), { status: 503, code: "api_rate_limit_unavailable" });
    const data = result?.data;
    if (!data || typeof data.allowed !== "boolean" || !Number.isSafeInteger(data.retry_after_seconds) || data.retry_after_seconds < 0
        || !Number.isSafeInteger(data.remaining) || data.remaining < 0) {
      throw Object.assign(new Error("API rate-limit service returned an invalid response; request rejected."), { status: 503, code: "api_rate_limit_invalid_response" });
    }
    if (!data.allowed) throw Object.assign(new Error("API request rate limit exceeded."), {
      status: 429, code: "api_rate_limited", retryAfterSeconds: Math.max(1, data.retry_after_seconds),
    });
    return Object.freeze({ remaining: data.remaining });
  }
  return Object.freeze({ consume });
}

module.exports = { ROUTE_CLASS, classifyApiRequest, createDistributedApiRateLimiter };

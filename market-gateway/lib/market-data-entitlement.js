"use strict";

const IP_HASH_SECRET_MIN_LENGTH = 32;

function entitlementGateEnabled(env = process.env) {
  return !!env && env.MARKET_DATA_ENTITLEMENT_GATE_ENABLED === "true";
}

async function assertMarketDataEntitlement(serviceDb, userId, env = process.env) {
  if (!entitlementGateEnabled(env)) return Object.freeze({ enforced: false, allowed: false, tier: "demo", reason: "entitlement_gate_disabled" });
  if (!serviceDb || typeof serviceDb.rpc !== "function" || typeof userId !== "string" || !userId) {
    throw Object.assign(new Error("Server entitlement resolver is unavailable."), { status: 503, code: "entitlement_resolver_unavailable" });
  }
  let result;
  try {
    result = await serviceDb.rpc("resolve_market_data_entitlement", { p_user_id: userId });
  } catch {
    throw Object.assign(new Error("Market-data entitlement could not be verified."), { status: 503, code: "entitlement_check_failed" });
  }
  if (result?.error || !Array.isArray(result?.data) || result.data.length !== 1) {
    throw Object.assign(new Error("Market-data entitlement could not be verified."), { status: 503, code: "entitlement_check_failed" });
  }
  const row = result.data[0];
  if (row.allowed !== true || !["premium", "free_trial"].includes(row.tier) || typeof row.ends_at !== "string" || !Number.isFinite(Date.parse(row.ends_at))) {
    throw Object.assign(new Error("An active five-day trial or Premium entitlement is required for live market data."), { status: 403, code: "market_data_entitlement_required" });
  }
  return Object.freeze({ enforced: true, allowed: true, tier: row.tier, reason: row.reason, endsAt: row.ends_at || null });
}

function trustedClientIp(request, proxyHopsValue) {
  const hops = typeof proxyHopsValue === "string" && /^[1-5]$/.test(proxyHopsValue) ? Number(proxyHopsValue) : NaN;
  if (!Number.isInteger(hops) || hops < 1 || hops > 5 || !request || typeof request.ip !== "string" || !request.ip.trim()) {
    throw Object.assign(new Error("Trusted proxy configuration is required for trial abuse controls."), { status: 503, code: "trial_proxy_configuration_unavailable" });
  }
  return request.ip.trim();
}

function createTrialIpHash(ipAddress, secret) {
  if (typeof ipAddress !== "string" || !ipAddress.trim() ||
      typeof secret !== "string" || secret.length < IP_HASH_SECRET_MIN_LENGTH) {
    throw Object.assign(new Error("Trial abuse-control hashing is not configured."), { status: 503, code: "trial_abuse_control_unavailable" });
  }
  const crypto = require("node:crypto");
  return crypto.createHmac("sha256", secret).update(ipAddress.trim()).digest("hex");
}

async function claimMarketDataTrial(serviceDb, userId, ipHash) {
  if (!serviceDb || typeof serviceDb.rpc !== "function") {
    throw Object.assign(new Error("Trial claim service is unavailable."), { status: 503 });
  }
  const result = await serviceDb.rpc("claim_market_data_trial_server", {
    p_user_id: userId,
    p_ip_hash: ipHash
  });
  if (result?.error || !Array.isArray(result?.data) || result.data.length !== 1) {
    throw Object.assign(new Error("Trial could not be claimed safely."), { status: 503, code: "trial_claim_failed" });
  }
  return result.data[0];
}

module.exports = { IP_HASH_SECRET_MIN_LENGTH, entitlementGateEnabled, assertMarketDataEntitlement, trustedClientIp, createTrialIpHash, claimMarketDataTrial };

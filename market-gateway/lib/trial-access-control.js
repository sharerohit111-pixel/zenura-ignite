"use strict";

const DAY_MS = 86_400_000;
const TRIAL_DURATION_DAYS = 5;
const MAX_CLAIM_ATTEMPTS_PER_WINDOW = 3;
const CLAIM_WINDOW_MS = DAY_MS;

function toTimestamp(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveTrialAccess({
  trial = null,
  premiumEntitlements = [],
  now = Date.now(),
  marketDataRightsApproved = false,
  entitlementGateEnabled = false
} = {}) {
  const current = toTimestamp(now);
  if (current === null) throw new TypeError("A valid server timestamp is required.");
  if (!Array.isArray(premiumEntitlements)) {
    throw new TypeError("Premium entitlements must be an array.");
  }

  const premiumActive = premiumEntitlements.some((entitlement) => {
    if (!entitlement || entitlement.status !== "active") return false;
    const startsAt = toTimestamp(entitlement.starts_at ?? entitlement.startsAt);
    const endsAt = toTimestamp(entitlement.ends_at ?? entitlement.endsAt);
    return startsAt !== null && endsAt !== null && startsAt <= current && endsAt > current;
  });

  let trialActive = false;
  let trialEndsAt = null;
  if (trial) {
    const startedAt = toTimestamp(trial.started_at ?? trial.startedAt);
    const endsAt = toTimestamp(trial.ends_at ?? trial.endsAt);
    const exactWindow = startedAt !== null && endsAt !== null &&
      endsAt === startedAt + TRIAL_DURATION_DAYS * DAY_MS;
    trialActive = exactWindow && startedAt <= current && endsAt > current;
    if (trialActive) trialEndsAt = new Date(endsAt).toISOString();
  }

  const tier = premiumActive ? "premium" : trialActive ? "free_trial" : "demo";
  const entitlementAllowsLiveData = premiumActive || trialActive;
  const liveMarketData = entitlementGateEnabled === true &&
    marketDataRightsApproved === true && entitlementAllowsLiveData;

  return Object.freeze({
    tier,
    premiumActive,
    trialActive,
    entitlementAllowsLiveData,
    liveMarketData,
    demoTrading: true,
    marketReplay: true,
    trialEndsAt,
    reason: liveMarketData ? "authorized" :
      !entitlementGateEnabled ? "entitlement_gate_disabled" :
      !marketDataRightsApproved ? "market_data_rights_not_approved" :
      "no_active_trial_or_premium"
  });
}

function trialClaimRateLimit({ attempts, windowStartedAt, now = Date.now() } = {}) {
  const current = toTimestamp(now);
  const started = toTimestamp(windowStartedAt);
  if (current === null) throw new TypeError("A valid server timestamp is required.");
  if (!Number.isInteger(attempts) || attempts < 0) {
    throw new TypeError("Claim attempts must be a non-negative integer.");
  }
  const windowExpired = started === null || current - started >= CLAIM_WINDOW_MS;
  const nextAttempts = windowExpired ? 1 : attempts + 1;
  return Object.freeze({
    allowed: nextAttempts <= MAX_CLAIM_ATTEMPTS_PER_WINDOW,
    attempts: nextAttempts,
    windowStartedAt: new Date(windowExpired ? current : started).toISOString(),
    maxAttempts: MAX_CLAIM_ATTEMPTS_PER_WINDOW,
    windowMs: CLAIM_WINDOW_MS
  });
}

module.exports = {
  DAY_MS,
  TRIAL_DURATION_DAYS,
  MAX_CLAIM_ATTEMPTS_PER_WINDOW,
  resolveTrialAccess,
  trialClaimRateLimit
};

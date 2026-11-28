"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DAY_MS,
  resolveTrialAccess,
  trialClaimRateLimit
} = require("../lib/trial-access-control");

const start = Date.parse("2026-11-29T00:00:00.000Z");
const trial = { started_at: new Date(start).toISOString(), ends_at: new Date(start + 5 * DAY_MS).toISOString() };

test("trial is active before its exact five-day expiry", () => {
  const result = resolveTrialAccess({ trial, now: start + 1, entitlementGateEnabled: true, marketDataRightsApproved: true });
  assert.equal(result.tier, "free_trial");
  assert.equal(result.entitlementAllowsLiveData, true);
  assert.equal(result.liveMarketData, true);
  assert.equal(result.demoTrading, true);
  assert.equal(result.marketReplay, true);
});

test("trial expires at the exact five-day boundary and falls back to Demo", () => {
  const result = resolveTrialAccess({ trial, now: start + 5 * DAY_MS, entitlementGateEnabled: true, marketDataRightsApproved: true });
  assert.equal(result.tier, "demo");
  assert.equal(result.liveMarketData, false);
  assert.equal(result.demoTrading, true);
  assert.equal(result.marketReplay, true);
});

test("Premium is active only inside its server-issued start/end window", () => {
  const premiumEntitlements = [{ status: "active", starts_at: new Date(start + DAY_MS).toISOString(), ends_at: new Date(start + 91 * DAY_MS).toISOString() }];
  assert.equal(resolveTrialAccess({ premiumEntitlements, now: start }).tier, "demo");
  assert.equal(resolveTrialAccess({ premiumEntitlements, now: start + DAY_MS }).tier, "premium");
});

test("active Premium overrides an expired trial", () => {
  const premiumEntitlements = [{ status: "active", starts_at: new Date(start).toISOString(), ends_at: new Date(start + 90 * DAY_MS).toISOString() }];
  const result = resolveTrialAccess({ trial, premiumEntitlements, now: start + 6 * DAY_MS, entitlementGateEnabled: true, marketDataRightsApproved: true });
  assert.equal(result.tier, "premium");
  assert.equal(result.liveMarketData, true);
});

test("revoked, future, and expired Premium entitlements do not authorize access", () => {
  const premiumEntitlements = [
    { status: "revoked", starts_at: new Date(start - DAY_MS).toISOString(), ends_at: new Date(start + DAY_MS).toISOString() },
    { status: "active", starts_at: new Date(start + DAY_MS).toISOString(), ends_at: new Date(start + 2 * DAY_MS).toISOString() },
    { status: "active", starts_at: new Date(start - 2 * DAY_MS).toISOString(), ends_at: new Date(start).toISOString() }
  ];
  assert.equal(resolveTrialAccess({ premiumEntitlements, now: start }).tier, "demo");
});

test("malformed non-five-day trial fails closed", () => {
  const malformed = { started_at: new Date(start).toISOString(), ends_at: new Date(start + 6 * DAY_MS).toISOString() };
  const result = resolveTrialAccess({ trial: malformed, now: start + 1, entitlementGateEnabled: true, marketDataRightsApproved: true });
  assert.equal(result.tier, "demo");
  assert.equal(result.liveMarketData, false);
});

test("market-data rights approval is independently mandatory", () => {
  const result = resolveTrialAccess({ trial, now: start + 1, entitlementGateEnabled: true, marketDataRightsApproved: false });
  assert.equal(result.entitlementAllowsLiveData, true);
  assert.equal(result.liveMarketData, false);
  assert.equal(result.reason, "market_data_rights_not_approved");
});

test("production entitlement gate remains off unless explicitly enabled", () => {
  const result = resolveTrialAccess({ trial, now: start + 1, marketDataRightsApproved: true });
  assert.equal(result.tier, "free_trial");
  assert.equal(result.liveMarketData, false);
  assert.equal(result.reason, "entitlement_gate_disabled");
});

test("Demo Trading and Market Replay remain available for every tier", () => {
  for (const options of [{}, { trial, now: start + 1 }, { trial, now: start + 6 * DAY_MS }]) {
    const result = resolveTrialAccess(options);
    assert.equal(result.demoTrading, true);
    assert.equal(result.marketReplay, true);
  }
});

test("claim rate limit allows three attempts in a rolling 24-hour window", () => {
  let state = { attempts: 0, windowStartedAt: null, now: start };
  for (let i = 0; i < 3; i += 1) {
    const next = trialClaimRateLimit(state);
    assert.equal(next.allowed, true);
    state = { attempts: next.attempts, windowStartedAt: next.windowStartedAt, now: start + i + 1 };
  }
  assert.equal(trialClaimRateLimit(state).allowed, false);
});

test("claim rate limit resets after 24 hours", () => {
  const result = trialClaimRateLimit({ attempts: 3, windowStartedAt: start, now: start + DAY_MS });
  assert.equal(result.allowed, true);
  assert.equal(result.attempts, 1);
});

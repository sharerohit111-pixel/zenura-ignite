"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  entitlementGateEnabled,
  assertMarketDataEntitlement,
  trustedClientIp,
  createTrialIpHash,
  claimMarketDataTrial
} = require("../lib/market-data-entitlement");

const uid = "11111111-2222-4333-8444-555555555555";

test("entitlement gate is disabled unless explicitly enabled", async () => {
  assert.equal(entitlementGateEnabled({}), false);
  assert.equal((await assertMarketDataEntitlement(null, uid, {})).enforced, false);
});

test("enabled gate checks the server resolver and allows only active Premium or trial", async () => {
  const calls = [];
  const db = { rpc: async (name, args) => { calls.push({ name, args }); return { data: [{ allowed: true, tier: "premium", reason: "active_premium", ends_at: "2027-01-01T00:00:00Z" }], error: null }; } };
  const result = await assertMarketDataEntitlement(db, uid, { MARKET_DATA_ENTITLEMENT_GATE_ENABLED: "true" });
  assert.equal(result.allowed, true);
  assert.equal(result.tier, "premium");
  assert.deepEqual(calls, [{ name: "resolve_market_data_entitlement", args: { p_user_id: uid } }]);
});

test("expired/revoked/demo rows are denied and resolver failures fail closed", async () => {
  const env = { MARKET_DATA_ENTITLEMENT_GATE_ENABLED: "true" };
  for (const row of [
    { allowed: false, tier: "demo", reason: "no_active_trial_or_premium" },
    { allowed: false, tier: "demo", reason: "revoked" },
    { allowed: true, tier: "demo", reason: "invalid" },
    { allowed: true, tier: "free_trial", reason: "missing-server-window", ends_at: null }
  ]) {
    const db = { rpc: async () => ({ data: [row], error: null }) };
    await assert.rejects(assertMarketDataEntitlement(db, uid, env), { status: 403, code: "market_data_entitlement_required" });
  }
  await assert.rejects(assertMarketDataEntitlement({ rpc: async () => ({ data: null, error: new Error("db") }) }, uid, env), { status: 503, code: "entitlement_check_failed" });
});

test("trusted proxy IP extraction requires an explicit bounded hop configuration", () => {
  const request = { ip: "203.0.113.8" };
  assert.equal(trustedClientIp(request, "1"), "203.0.113.8");
  assert.equal(trustedClientIp(request, "5"), "203.0.113.8");
  for (const value of [undefined, "", "0", "6", "1.5", "true"]) {
    assert.throws(() => trustedClientIp(request, value), { status: 503, code: "trial_proxy_configuration_unavailable" });
  }
});

test("trial IP abuse key is keyed, deterministic and never returns raw address", () => {
  const secret = "s".repeat(40);
  const first = createTrialIpHash("203.0.113.8", secret);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, createTrialIpHash("203.0.113.8", secret));
  assert.notEqual(first, createTrialIpHash("203.0.113.9", secret));
  assert.notEqual(first, createTrialIpHash("203.0.113.8", "t".repeat(40)));
  assert.throws(() => createTrialIpHash("203.0.113.8", "short"), { code: "trial_abuse_control_unavailable" });
});

test("claim RPC is server-side and passes only verified identity plus keyed IP hash", async () => {
  const calls = [];
  const db = { rpc: async (name, args) => { calls.push({ name, args }); return { data: [{ claim_status: "claimed", started_at: "2026-11-29T00:00:00Z", ends_at: "2026-12-04T00:00:00Z" }], error: null }; } };
  const result = await claimMarketDataTrial(db, uid, "a".repeat(64));
  assert.equal(result.claim_status, "claimed");
  assert.deepEqual(calls, [{ name: "claim_market_data_trial_server", args: { p_user_id: uid, p_ip_hash: "a".repeat(64) } }]);
});

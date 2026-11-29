"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MarketDataProviderRouter, validateProviderPlan, validateInstrumentMasterResult } = require("../lib/market-data-provider-router");
const { ProviderRateLimitPolicy } = require("../lib/provider-rate-limit");

const NOW = 1_800_000_000_000;
process.env.MARKET_DATA_RIGHTS_APPROVED = "true";
process.env.MARKET_DATA_RIGHTS_REFERENCE = "test-only-provider-rights";
process.env.MARKET_DATA_REGULATORY_APPROVED = "true";
process.env.MARKET_DATA_REGULATORY_REFERENCE = "test-only-product-clearance";
const plan = {
  quote: ["vendor-primary", "vendor-fallback"],
  candles: ["vendor-primary"],
  depth: ["vendor-primary", "vendor-fallback"],
  instrumentMaster: ["vendor-primary"],
  stream: ["vendor-primary", "vendor-fallback"],
};
function quote(providerId, overrides = {}) {
  return {
    providerId,
    instrumentId: "NSE_EQ|INE002A01018",
    exchange: "NSE",
    lastPricePaise: 123450,
    receivedAtMs: NOW - 100,
    exchangeTimestampMs: NOW - 200,
    lastTradeTimestampMs: NOW - 250,
    sourceSequence: providerId + "-tick-1",
    entitlementReference: "entitlement-" + providerId,
    attribution: { displayName: providerId.toUpperCase() },
    ...overrides,
  };
}
function provider(providerId, getQuote) {
  return {
    providerId,
    getQuote,
    getCandles: async () => ({ providerId, instrumentId: "NSE_EQ|INE002A01018", exchange: "NSE", entitlementReference: "entitlement-" + providerId, attribution: { displayName: providerId } }),
    getDepth: async () => ({ providerId, instrumentId: "NSE_EQ|INE002A01018", exchange: "NSE", entitlementReference: "entitlement-" + providerId, attribution: { displayName: providerId } }),
    getInstrumentMaster: async () => ({ providerId, instrumentId: "NSE_EQ|INE002A01018", exchange: "NSE", entitlementReference: "entitlement-" + providerId, attribution: { displayName: providerId } }),
    openStream: async () => ({ providerId, instrumentId: "NSE_EQ|INE002A01018", exchange: "NSE", entitlementReference: "entitlement-" + providerId, attribution: { displayName: providerId } }),
    getHealth: async () => ({ healthy: true }),
  };
}
function makeRouter(providers, entitlementResolver = async ({ providerId }) => ({ approved: true, paperTradingAllowed: true, redistributionAllowed: true, reference: "entitlement-" + providerId, rightsApprovalReference: "written-rights-" + providerId, regulatoryApprovalReference: "regulatory-" + providerId })) {
  return new MarketDataProviderRouter({
    providers: new Map(providers),
    plan,
    entitlementResolver,
    rateLimiter: { consume: async () => ({ remaining: 100 }) },
    clock: () => NOW,
  });
}
const request = { userId: "user-1", instrumentId: "NSE_EQ|INE002A01018", exchange: "NSE" };



test("instrument-master router accepts only per-row provenance bound to one attested artifact", () => {
  const digest = "a".repeat(64);
  const result = {
    providerId: "vendor-primary", generatedAtMs: NOW - 100,
    sourceReference: "publication-2026-11-29", sourceSha256: digest,
    sourceDate: "2026-11-29", sourceVersion: "v2026-11-29",
    ingestionId: "ingest-001", authorityId: "trusted-authority",
    publicationReference: "publication-2026-11-29",
    sourceUrl: "https://provider.example/instruments.gz",
    instruments: [{
      providerId: "vendor-primary", instrumentId: "EQ:NSE:INE002A01018",
      exchange: "NSE", providerInstrumentKey: "NSE_EQ|INE002A01018",
      providerSymbol: "RELIANCE-EQ", sourceSha256: digest, sourceDate: "2026-11-29",
      ingestionId: "ingest-001", sourceVersion: "v2026-11-29",
      sourceUrl: "https://provider.example/instruments.gz",
      authorityId: "trusted-authority",
      publicationReference: "publication-2026-11-29",
      sourceAttestation: {
        authorityId: "trusted-authority",
        publicationReference: "publication-2026-11-29",
        sourceUrl: "https://provider.example/instruments.gz",
        sourceVersion: "v2026-11-29", ingestionId: "ingest-001", sourceSha256: digest, sourceDate: "2026-11-29", attestedAtMs: NOW - 50,
      },
    }],
  };
  assert.doesNotThrow(() => validateInstrumentMasterResult(result, NOW));
  assert.throws(() => validateInstrumentMasterResult({ ...result, sourceDate: "2026-11-21", instruments: result.instruments.map(item => ({ ...item, sourceDate: "2026-11-21", sourceAttestation: { ...item.sourceAttestation, sourceDate: "2026-11-21" } })) }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({ ...result, sourceDate: "2026-11-30", instruments: result.instruments.map(item => ({ ...item, sourceDate: "2026-11-30", sourceAttestation: { ...item.sourceAttestation, sourceDate: "2026-11-30" } })) }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], providerInstrumentKey: "" }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], providerSymbol: "" }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result,
    instruments: [{
      ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, sourceSha256: "b".repeat(64) },
    }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result,
    instruments: [{
      ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, sourceDate: "2026-11-28" },
    }],
  }, NOW), { code: "invalid_market_data" });

  assert.throws(() => validateInstrumentMasterResult({
    ...result, sourceSha256: "b".repeat(64),
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, sourceUrl: "http://provider.example/instruments.gz",
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, sourceUrl: undefined,
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], sourceAttestation: undefined }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, attestedAtMs: NOW + 1 },
    }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, attestedAtMs: undefined },
    }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], ingestionId: "different-ingestion" }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, sourceUrl: "http://provider.example/file" },
    }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0],
      sourceAttestation: { ...result.instruments[0].sourceAttestation, sourceUrl: "https://other.example/file" },
    }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], sourceUrl: "https://other.example/file" }],
  }, NOW), { code: "invalid_market_data" });
  assert.throws(() => validateInstrumentMasterResult({
    ...result, instruments: [{ ...result.instruments[0], authorityId: "different-authority" }],
  }, NOW), { code: "invalid_market_data" });
});

test("global dual approval gate cannot be replaced by a caller-supplied no-op", async () => {
  const previous = {
    rights: process.env.MARKET_DATA_RIGHTS_APPROVED,
    rightsReference: process.env.MARKET_DATA_RIGHTS_REFERENCE,
    regulatory: process.env.MARKET_DATA_REGULATORY_APPROVED,
    regulatoryReference: process.env.MARKET_DATA_REGULATORY_REFERENCE,
  };
  process.env.MARKET_DATA_RIGHTS_APPROVED = "false";
  let resolverCalls = 0;
  let providerCalls = 0;
  const upstream = provider("upstox", async () => { providerCalls += 1; return quote("upstox"); });
  const router = new MarketDataProviderRouter({
    providers: new Map([["upstox", upstream]]),
    plan,
    entitlementResolver: async () => { resolverCalls += 1; return { approved: true, paperTradingAllowed: true, redistributionAllowed: true, reference: "fabricated", rightsApprovalReference: "fabricated", regulatoryApprovalReference: "fabricated" }; },
    rightsGate: () => ({ rightsReference: "caller-supplied", regulatoryReference: "caller-supplied" }),
    rateLimiter: { consume: async () => ({ remaining: 100 }) },
    clock: () => NOW,
  });
  try {
    await assert.rejects(router.route("quote", {}, request), { code: "market_data_rights_not_approved", status: 503 });
    assert.equal(resolverCalls, 0);
    assert.equal(providerCalls, 0);
  } finally {
    process.env.MARKET_DATA_RIGHTS_APPROVED = previous.rights;
    process.env.MARKET_DATA_RIGHTS_REFERENCE = previous.rightsReference;
    process.env.MARKET_DATA_REGULATORY_APPROVED = previous.regulatory;
    process.env.MARKET_DATA_REGULATORY_REFERENCE = previous.regulatoryReference;
  }
});

test("router construction rejects a missing shared rate limiter", () => {
  assert.throws(() => new MarketDataProviderRouter({ providers: new Map(), plan, entitlementResolver: async () => ({}) }), /dependencies are invalid/);
});

test("provider plan requires ordered, non-empty, unique provider ids", () => {
  assert.deepEqual(validateProviderPlan(plan).quote, ["vendor-primary", "vendor-fallback"]);
  assert.throws(() => validateProviderPlan({ ...plan, quote: [] }));
  assert.throws(() => validateProviderPlan({ ...plan, quote: ["vendor-primary", "vendor-primary"] }));
});

test("routes to first authorized and healthy provider with attribution", async () => {
  const router = makeRouter([
    ["vendor-primary", provider("vendor-primary", async () => quote("vendor-primary"))],
    ["vendor-fallback", provider("vendor-fallback", async () => quote("vendor-fallback"))],
  ]);
  const result = await router.route("quote", {}, request);
  assert.equal(result.providerId, "vendor-primary");
  assert.equal(result.entitlementReference, "entitlement-vendor-primary");
});

test("fails over after upstream outage to independently entitled provider", async () => {
  const first = provider("vendor-primary", async () => { throw Object.assign(new Error("timeout"), { status: 503 }); });
  const second = provider("vendor-fallback", async () => quote("vendor-fallback"));
  const router = makeRouter([["vendor-primary", first], ["vendor-fallback", second]]);
  const result = await router.route("quote", {}, request);
  assert.equal(result.providerId, "vendor-fallback");
});

test("does not use a provider without explicit per-user entitlement", async () => {
  const router = makeRouter(
    [["vendor-primary", provider("vendor-primary", async () => quote("vendor-primary"))]],
    async () => ({ approved: false })
  );
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable" });
});

test("stale first provider is rejected and only fresh authorized fallback can serve", async () => {
  const stale = provider("vendor-primary", async () => quote("vendor-primary", { exchangeTimestampMs: NOW - 16000 }));
  const fresh = provider("vendor-fallback", async () => quote("vendor-fallback"));
  const router = makeRouter([["vendor-primary", stale], ["vendor-fallback", fresh]]);
  const result = await router.route("quote", {}, request);
  assert.equal(result.providerId, "vendor-fallback");
});

test("fails closed when all sources are stale or unhealthy", async () => {
  const stale = provider("vendor-primary", async () => quote("vendor-primary", { receivedAtMs: NOW - 20000 }));
  const down = provider("vendor-fallback", async () => quote("vendor-fallback"));
  down.getHealth = async () => ({ healthy: false });
  const router = makeRouter([["vendor-primary", stale], ["vendor-fallback", down]]);
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable", status: 503 });
});

test("does not silently accept a provider response for a different instrument", async () => {
  const wrong = provider("vendor-primary", async () => quote("vendor-primary", { instrumentId: "NSE_EQ|WRONG" }));
  const router = makeRouter([["vendor-primary", wrong]]);
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable" });
});

test("rate-limit policy enforces per-provider, operation and user windows", () => {
  let now = NOW;
  const policy = new ProviderRateLimitPolicy({
    limits: { "vendor-primary:quote": { capacity: 2, windowMs: 1000 } },
    clock: () => now,
  });
  assert.equal(policy.consume("vendor-primary", "quote", { userId: "u1" }).remaining, 1);
  assert.equal(policy.consume("vendor-primary", "quote", { userId: "u1" }).remaining, 0);
  assert.throws(() => policy.consume("vendor-primary", "quote", { userId: "u1" }), { code: "provider_rate_limited", status: 429 });
  assert.equal(policy.consume("vendor-primary", "quote", { userId: "u2" }).remaining, 1);
  now += 1000;
  assert.equal(policy.consume("vendor-primary", "quote", { userId: "u1" }).remaining, 1);
});


test("distributed quota denial skips that provider and never calls its upstream adapter", async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const primary = provider("vendor-primary", async () => { primaryCalls += 1; return quote("vendor-primary"); });
  const fallback = provider("vendor-fallback", async () => { fallbackCalls += 1; return quote("vendor-fallback"); });
  const rateLimiter = {
    consume: async (providerId) => {
      if (providerId === "vendor-primary") throw Object.assign(new Error("quota"), { status: 429 });
      return { remaining: 5 };
    },
  };
  const router = new MarketDataProviderRouter({
    providers: new Map([["vendor-primary", primary], ["vendor-fallback", fallback]]),
    plan, rateLimiter,
    entitlementResolver: async ({ providerId }) => ({ approved: true, paperTradingAllowed: true, redistributionAllowed: true, reference: "entitlement-" + providerId, rightsApprovalReference: "written-rights-" + providerId, regulatoryApprovalReference: "regulatory-" + providerId }),
    clock: () => NOW,
  });
  const result = await router.route("quote", {}, request);
  assert.equal(result.providerId, "vendor-fallback");
  assert.equal(primaryCalls, 0);
  assert.equal(fallbackCalls, 1);
});

test("distributed quota service failure fails closed when no other provider is configured", async () => {
  let providerCalls = 0;
  const primary = provider("vendor-primary", async () => { providerCalls += 1; return quote("vendor-primary"); });
  const router = new MarketDataProviderRouter({
    providers: new Map([["vendor-primary", primary]]),
    plan: { ...plan, quote: ["vendor-primary"] },
    rateLimiter: { consume: async () => { throw Object.assign(new Error("quota db down"), { status: 503 }); } },
    entitlementResolver: async () => ({ approved: true, paperTradingAllowed: true, redistributionAllowed: true, reference: "entitlement-vendor-primary", rightsApprovalReference: "written-rights-vendor-primary", regulatoryApprovalReference: "regulatory-vendor-primary" }),
    clock: () => NOW,
  });
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable", status: 503 });
  assert.equal(providerCalls, 0);
});

test("requires explicit paper-trading and redistribution rights, not a generic API entitlement", async () => {
  let calls = 0;
  const upstream = provider("vendor-primary", async () => { calls += 1; return quote("vendor-primary"); });
  const router = makeRouter([["vendor-primary", upstream]], async () => ({
    approved: true, reference: "broker-api-access-only",
  }));
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable" });
  assert.equal(calls, 0);
});

test("hard-blocks providers whose published terms/support prohibit live-data paper trading", async () => {
  let calls = 0;
  const dhan = provider("dhan", async () => { calls += 1; return quote("dhan"); });
  const router = makeRouter([["dhan", dhan]]);
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable" });
  assert.equal(calls, 0);
});

test("synthetic Demo fixtures cannot be admitted as a live provider or fallback", async () => {
  let calls = 0;
  const demo = provider("synthetic-demo", async () => { calls += 1; return quote("synthetic-demo"); });
  const router = makeRouter([["synthetic-demo", demo]]);
  await assert.rejects(router.route("quote", {}, request), { code: "market_data_unavailable" });
  assert.equal(calls, 0);
});

test("routes a stream only when provider identity and a closable subscription handle match the request",async()=>{
 const upstream=provider("vendor-primary",async()=>quote("vendor-primary"));
 let calls=0;
 upstream.openStream=async()=>{calls++;return {
  providerId:"vendor-primary",instrumentId:request.instrumentId,exchange:request.exchange,
  entitlementReference:"entitlement-vendor-primary",attribution:{displayName:"vendor-primary"},
  stream:{close(){},subscribe(){}},
 };};
 const router=makeRouter([["vendor-primary",upstream]]);
 const result=await router.route("stream",{},request);
 assert.equal(calls,1);
 assert.equal(result.instrumentId,request.instrumentId);
 assert.equal(result.exchange,request.exchange);
 assert.equal(typeof result.stream.close,"function");
 assert.equal(typeof result.stream.subscribe,"function");
});
test("closes rejected provider stream handles before attempting fallback", async () => {
 let closed = 0;
 const upstream = provider("vendor-primary", async () => quote("vendor-primary"));
 upstream.openStream = async () => ({
  providerId: "vendor-primary", instrumentId: "EQ:BSE:WRONG", exchange: "BSE",
  entitlementReference: "entitlement-vendor-primary", attribution: { displayName: "vendor-primary" },
  stream: { close: async () => { closed += 1; }, subscribe() {} },
 });
 const router = makeRouter([["vendor-primary", upstream]]);
 await assert.rejects(router.route("stream", {}, request), { code: "market_data_unavailable", status: 503 });
 assert.equal(closed, 1);
});
test("rejects stream subscriptions returned for a different canonical instrument",async()=>{
 const upstream=provider("vendor-primary",async()=>quote("vendor-primary"));
 let calls=0;
 upstream.openStream=async()=>{calls++;return {
  providerId:"vendor-primary",instrumentId:"EQ:BSE:INE002A01018",exchange:"BSE",
  entitlementReference:"entitlement-vendor-primary",attribution:{displayName:"vendor-primary"},
  stream:{close(){},subscribe(){}},
 };};
 const router=makeRouter([["vendor-primary",upstream]]);
 await assert.rejects(router.route("stream",{},request),{code:"market_data_unavailable",status:503});
 assert.equal(calls,1);
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCentralMarketFeed } = require("../lib/central-market-feed");

const NOW = 1_800_000_000_000;
const entitlement = {
  approved: true,
  paperTradingAllowed: true,
  redistributionAllowed: true,
  reference: "vendor-entitlement-1",
  rightsApprovalReference: "signed-rights-1",
  regulatoryApprovalReference: "legal-clearance-1",
};
function makeHarness(overrides = {}) {
  const published = [];
  const statuses = [];
  let eventHandler;
  let errorHandler;
  let closeCount = 0;
  const provider = {
    providerId: "vendor-truedata",
    async getHealth() { return { healthy: true }; },
    async openStream({ onEvent, onError }) {
      eventHandler = onEvent;
      errorHandler = onError;
      return { async close() { closeCount += 1; } };
    },
    ...overrides.provider,
  };
  const feed = createCentralMarketFeed({
    provider,
    principal: { userId: "feed-user", tenantId: "feed-tenant" },
    instruments: [{ instrumentId: "NSE_EQ|INE001A01036", exchange: "NSE" }],
    transport: overrides.transport || { async publish(channel, event) { published.push({ channel, event }); } },
    assertRightsApproved: overrides.assertRightsApproved || (() => true),
    resolveProviderEntitlement: overrides.resolveProviderEntitlement || (async () => entitlement),
    clock: () => NOW,
    onStatus: (value) => statuses.push(value),
  });
  return {
    feed, published, statuses,
    emit: (event) => eventHandler(event),
    triggerError: (error) => errorHandler(error),
    closeCount: () => closeCount,
  };
}
function quote(overrides = {}) {
  return {
    providerId: "vendor-truedata",
    instrumentId: "NSE_EQ|INE001A01036",
    exchange: "NSE",
    lastPricePaise: 12345,
    receivedAtMs: NOW,
    exchangeTimestampMs: NOW - 100,
    lastTradeTimestampMs: NOW - 100,
    sourceSequence: "seq-1",
    entitlementReference: "adapter-entitlement",
    attribution: { displayName: "Approved Vendor" },
    ...overrides,
  };
}

test("central feed starts only after health, rights and per-instrument entitlement checks", async () => {
  const h = makeHarness();
  assert.equal(await h.feed.start(), true);
  assert.equal(h.feed.getStatus().state, "running");
  assert.equal(h.statuses[0].state, "starting");
  assert.equal(h.statuses.at(-1).state, "running");
});

test("central feed rejects provider events carrying a different user or tenant identity", async () => {
  const h = makeHarness();
  await h.feed.start();
  await assert.rejects(h.emit(quote({ userId: "other-user" })), { code: "market_feed_principal_mismatch" });
  await assert.rejects(h.emit(quote({ tenantId: "other-tenant", sourceSequence: "seq-tenant" })), { code: "market_feed_principal_mismatch" });
  assert.equal(h.published.length, 0);
});

test("central feed requires a user and tenant principal before creating a provider stream", () => {
  assert.throws(() => createCentralMarketFeed({
    provider: { providerId: "vendor-truedata", async getHealth() { return { healthy: true }; }, async openStream() { return { async close() {} }; } },
    instruments: [{ instrumentId: "NSE_EQ|INE001A01036", exchange: "NSE" }],
    transport: { async publish() {} },
    assertRightsApproved: () => true,
    resolveProviderEntitlement: async () => entitlement,
  }), TypeError);
});

test("central feed fails closed when the global documentary gate is closed", async () => {
  const h = makeHarness({ assertRightsApproved: () => {
    throw Object.assign(new Error("approval required"), { code: "market_data_rights_not_approved" });
  } });
  await assert.rejects(h.feed.start(), { code: "market_data_rights_not_approved" });
  assert.equal(h.feed.getStatus().state, "blocked");
});

test("central feed refuses missing multi-user redistribution entitlement", async () => {
  const h = makeHarness({ resolveProviderEntitlement: async () => ({ ...entitlement, redistributionAllowed: false }) });
  await assert.rejects(h.feed.start(), { code: "market_data_entitlement_denied" });
  assert.equal(h.feed.getStatus().state, "blocked");
});

test("only fresh events for configured instruments and selected provider are published", async () => {
  const h = makeHarness();
  await h.feed.start();
  assert.equal(await h.emit(quote()), true);
  assert.equal(h.published.length, 1);
  assert.equal(h.published[0].channel, "s-trade:market-data:NSE_EQ%7CINE001A01036");
  assert.equal(h.published[0].event.lastPricePaise, 12345);
  assert.equal(h.published[0].event.userId, "feed-user");
  assert.equal(h.published[0].event.tenantId, "feed-tenant");
  assert.equal(h.published[0].event.rightsApprovalReference, "signed-rights-1");
  await assert.rejects(h.emit(quote({ providerId: "synthetic-demo", sourceSequence: "seq-2" })), { code: "invalid_market_data" });
  await assert.rejects(h.emit(quote({ instrumentId: "BSE_EQ|INE001A01036", sourceSequence: "seq-3" })), { code: "invalid_market_data" });
  await assert.rejects(h.emit(quote({ exchangeTimestampMs: NOW + 1, sourceSequence: "seq-4" })), { code: "stale_market_data" });
  assert.equal(h.published.length, 1);
});

test("duplicate source sequences are rejected and stop closes the stream", async () => {
  const h = makeHarness();
  await h.feed.start();
  await h.emit(quote());
  await assert.rejects(h.emit(quote()), { code: "duplicate_market_data_event" });
  assert.equal(await h.feed.stop(), true);
  assert.equal(h.closeCount(), 1);
  assert.equal(h.feed.getStatus().state, "stopped");
  assert.equal(await h.feed.stop(), false);
  assert.equal(await h.emit(quote({ sourceSequence: "seq-2" })), false);
});

test("stream errors degrade the feed without marking quotes live", async () => {
  const h = makeHarness();
  await h.feed.start();
  h.triggerError(Object.assign(new Error("upstream disconnected"), { code: "socket_closed" }));
  assert.equal(h.feed.getStatus().state, "degraded");
  assert.equal(h.feed.getStatus().errorCode, "socket_closed");
});

test("stop during provider health check prevents entitlement and stream startup", async () => {
  let finishHealth;
  let entitlementCalls = 0;
  let openCalls = 0;
  const h = makeHarness({
    provider: {
      getHealth: () => new Promise((resolve) => { finishHealth = resolve; }),
      async openStream() { openCalls += 1; return { async close() {} }; },
    },
    resolveProviderEntitlement: async () => { entitlementCalls += 1; return entitlement; },
  });
  const starting = h.feed.start();
  await Promise.resolve();
  assert.equal(await h.feed.stop(), true);
  finishHealth({ healthy: true });
  assert.equal(await starting, false);
  assert.equal(h.feed.getStatus().state, "stopped");
  assert.equal(entitlementCalls, 0);
  assert.equal(openCalls, 0);
});

test("late provider startup rejection cannot overwrite stopped state", async () => {
  let rejectOpen;
  const h = makeHarness({
    provider: {
      openStream: () => new Promise((resolve, reject) => { rejectOpen = reject; }),
    },
  });
  const starting = h.feed.start();
  for (let i = 0; i < 12 && !rejectOpen; i++) await Promise.resolve();
  assert.equal(typeof rejectOpen, "function");
  assert.equal(await h.feed.stop(), true);
  rejectOpen(Object.assign(new Error("late socket failure"), { code: "late_socket_failure" }));
  assert.equal(await starting, false);
  assert.equal(h.feed.getStatus().state, "stopped");
  assert.notEqual(h.feed.getStatus().errorCode, "late_socket_failure");
});


test("serializes concurrent duplicate callbacks and publishes a source sequence only once", async () => {
  const h = makeHarness();
  await h.feed.start();
  const results = await Promise.allSettled([h.emit(quote()), h.emit(quote())]);
  assert.equal(results.filter((result) => result.status === "fulfilled" && result.value === true).length, 1);
  assert.equal(results.filter((result) => result.status === "rejected" && result.reason.code === "duplicate_market_data_event").length, 1);
  assert.equal(h.published.length, 1);
});

test("rejects older trade timestamps after a newer event has been published", async () => {
  const h = makeHarness();
  await h.feed.start();
  assert.equal(await h.emit(quote({ sourceSequence: "seq-new", lastTradeTimestampMs: NOW - 50 })), true);
  await assert.rejects(
    h.emit(quote({ sourceSequence: "seq-old", lastTradeTimestampMs: NOW - 100 })),
    { code: "out_of_order_market_data_event" },
  );
  assert.equal(h.published.length, 1);
});

test("stop waits for an already-started asynchronous publish and prevents later queued publishes", async () => {
  let releasePublish;
  let publishStarted;
  const started = new Promise((resolve) => { publishStarted = resolve; });
  const gate = new Promise((resolve) => { releasePublish = resolve; });
  const h = makeHarness({
    transport: { async publish() { publishStarted(); await gate; } },
  });
  await h.feed.start();
  const event = h.emit(quote());
  await started;
  let stopResolved = false;
  const stopping = h.feed.stop().then(() => { stopResolved = true; });
  await Promise.resolve();
  assert.equal(stopResolved, false);
  releasePublish();
  assert.equal(await event, false);
  await stopping;
  assert.equal(stopResolved, true);
  assert.equal(h.feed.getStatus().state, "stopped");
});

test("Redis publish failure degrades the feed and prevents subsequent event delivery", async () => {
  let publishCalls = 0;
  const h = makeHarness({
    transport: { async publish() {
      publishCalls += 1;
      throw Object.assign(new Error("redis unavailable"), { code: "redis_publish_failed" });
    } },
  });
  await h.feed.start();
  await assert.rejects(h.emit(quote()), { code: "redis_publish_failed" });
  assert.equal(h.feed.getStatus().state, "degraded");
  assert.equal(h.feed.getStatus().errorCode, "redis_publish_failed");
  assert.equal(await h.emit(quote({ sourceSequence: "seq-2", lastTradeTimestampMs: NOW - 50 })), false);
  assert.equal(publishCalls, 1);
});

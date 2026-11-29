"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCentralFeedProviderBridge } = require("../lib/central-feed-provider-bridge");

function harness(overrides = {}) {
  const opened = [];
  const attachments = [];
  let healthCalls = 0;
  const adapterOverrides = overrides.adapter || {};
  const adapter = {
    ...adapterOverrides,
    providerId: "fyers",
    async getHealth() {
      healthCalls += 1;
      return adapterOverrides.getHealth ? adapterOverrides.getHealth() : { healthy: true };
    },
    async openStream(args) {
      const result = adapterOverrides.openStream
        ? await adapterOverrides.openStream(args)
        : (() => {
            const stream = { closed: 0, async close() { this.closed += 1; } };
            return {
              providerId: "fyers",
              instrumentId: args.instrumentId,
              exchange: args.exchange,
              entitlementReference: args.entitlementReference,
              stream,
            };
          })();
      if (result?.stream) opened.push({ args, stream: result.stream });
      return result;
    },
  };
  const bridge = createCentralFeedProviderBridge({
    adapter,
    attachStream: async args => {
      attachments.push(args);
      return { async close() { args.closed = true; } };
    },
  });
  return { bridge, opened, attachments, healthCalls: () => healthCalls };
}

const principal = { userId: "user-1", tenantId: "tenant-1" };
const instruments = [
  { instrumentId: "EQ:NSE:INE002A01018", exchange: "NSE", entitlementReference: "entitlement-1" },
  { instrumentId: "EQ:BSE:INE002A01018", exchange: "BSE", entitlementReference: "entitlement-2" },
];

test("bridge adapts one central multi-instrument stream into per-instrument adapter streams", async () => {
  const h = harness();
  assert.deepEqual(await h.bridge.getHealth(), { healthy: true });
  assert.equal(h.healthCalls(), 1);
  const received = [];
  const errors = [];
  const stream = await h.bridge.openStream({
    principal, instruments,
    onEvent: event => received.push(event),
    onError: error => errors.push(error.code),
  });
  assert.equal(h.opened.length, 2);
  assert.equal(h.attachments.length, 2);
  assert.equal(h.opened[0].args.principal.userId, principal.userId);
  assert.equal(h.opened[0].args.entitlementReference, "entitlement-1");
  assert.equal(h.opened[1].args.entitlementReference, "entitlement-2");

  const input = {
    providerId: "fyers",
    instrumentId: instruments[0].instrumentId,
    exchange: "NSE",
    lastPricePaise: 12345,
    receivedAtMs: Date.now(),
    exchangeTimestampMs: Date.now(),
    lastTradeTimestampMs: Date.now(),
    sourceSequence: "seq-1",
    attribution: { displayName: "FYERS" },
  };
  assert.equal(h.attachments[0].onEvent(input), 1);
  assert.equal(received[0].userId, principal.userId);
  assert.equal(received[0].tenantId, principal.tenantId);
  assert.equal(received[0].entitlementReference, "entitlement-1");
  assert.deepEqual(errors, []);

  assert.equal(await stream.close(), true);
  assert.equal(await stream.close(), false);
  assert.deepEqual(h.opened.map(item => item.stream.closed), [1, 1]);
  assert.equal(h.attachments.every(item => item.closed), true);
});

test("bridge rejects provider events with mismatched user, tenant, instrument or provider identity", async () => {
  const h = harness();
  const errors = [];
  const stream = await h.bridge.openStream({
    principal, instruments: [instruments[0]],
    onEvent: () => assert.fail("mismatched event must not be delivered"),
    onError: error => errors.push(error.code),
  });
  const attach = h.attachments[0];
  for (const override of [
    { userId: "another-user" },
    { tenantId: "another-tenant" },
    { providerId: "angelone" },
    { instrumentId: instruments[1].instrumentId },
  ]) {
    attach.onEvent({
      providerId: "fyers", instrumentId: instruments[0].instrumentId, exchange: "NSE",
      ...override,
    });
  }
  assert.deepEqual(errors, Array(4).fill("market_feed_principal_mismatch"));
  await stream.close();
});

test("bridge closes already-opened instrument streams when a later adapter open fails", async () => {
  const h = harness({
    adapter: {
      async openStream(args) {
        if (args.instrumentId === instruments[1].instrumentId) {
          throw Object.assign(new Error("provider socket rejected"), { code: "provider_socket_rejected" });
        }
        const stream = { closed: 0, async close() { this.closed += 1; } };
        return {
          providerId: "fyers", instrumentId: args.instrumentId, exchange: args.exchange,
          entitlementReference: args.entitlementReference, stream,
        };
      },
    },
  });
  await assert.rejects(h.bridge.openStream({
    principal, instruments,
    onEvent: () => {}, onError: () => {},
  }), { code: "provider_socket_rejected" });
  assert.equal(h.opened[0].stream.closed, 1);
});

test("bridge rejects incomplete entitlement references before opening provider sockets", async () => {
  const h = harness();
  await assert.rejects(h.bridge.openStream({
    principal, instruments: [{ ...instruments[0], entitlementReference: "" }],
    onEvent: () => {}, onError: () => {},
  }), TypeError);
  assert.equal(h.opened.length, 0);
});

test("bridge closes malformed attachment and provider stream handles", async () => {
  let closed = 0;
  const adapter = {
    providerId: "fyers",
    async getHealth() { return { healthy: true }; },
    async openStream(args) {
      return {
        providerId: "fyers", instrumentId: args.instrumentId, exchange: args.exchange,
        entitlementReference: args.entitlementReference,
        stream: { async close() { closed += 1; } },
      };
    },
  };
  const bridge = createCentralFeedProviderBridge({
    adapter,
    attachStream: async () => ({}),
  });
  await assert.rejects(bridge.openStream({
    principal, instruments: [instruments[0]], onEvent: () => {}, onError: () => {},
  }), { code: "invalid_provider_stream" });
  assert.equal(closed, 1);
});

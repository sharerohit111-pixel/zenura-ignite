"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMarketFeedFanoutEventBridge } = require("../lib/market-feed-fanout-event-bridge");

function harness() {
  const subscriptions = new Map();
  const calls = [];
  const received = [];
  const transport = {
    async subscribe(channel, listener) {
      calls.push(["subscribe", channel]);
      subscriptions.set(channel, listener);
      return {
        async unsubscribe() {
          calls.push(["unsubscribe", channel]);
          subscriptions.delete(channel);
        },
      };
    },
  };
  const fanout = {
    async dispatch(event) {
      received.push(event);
      return 1;
    },
  };
  return {
    bridge: createMarketFeedFanoutEventBridge({ transport, fanout }),
    calls, received, subscriptions,
  };
}

test("acquires one transport subscription per unique instrument channel", async () => {
  const h = harness();
  const a = await h.bridge.acquire(["NSE_EQ|ABC", "NSE_EQ|ABC", "BSE_EQ|XYZ"].filter((x, i, a) => a.indexOf(x) === i));
  assert.equal(h.calls.filter(x => x[0] === "subscribe").length, 2);
  assert.equal(h.bridge.getStatus().channelCount, 2);
  assert.equal(h.bridge.getStatus().subscriberCount, 2);
  const event = { instrumentId: "NSE_EQ|ABC", userId: "u1", tenantId: "t1", providerId: "fyers" };
  await h.subscriptions.get("s-trade:market-data:NSE_EQ%7CABC")(event);
  assert.deepEqual(h.received, [event]);
  assert.equal(await a.release(), true);
  assert.equal(await a.release(), false);
  assert.equal(h.bridge.getStatus().channelCount, 0);
});

test("shares channel subscriptions across connections and unsubscribes after last release", async () => {
  const h = harness();
  const first = await h.bridge.acquire(["NSE:ABC"]);
  const second = await h.bridge.acquire(["NSE:ABC"]);
  assert.equal(h.calls.filter(x => x[0] === "subscribe").length, 1);
  assert.equal(h.bridge.getStatus().subscriberCount, 2);
  await first.release();
  assert.equal(h.calls.filter(x => x[0] === "unsubscribe").length, 0);
  await second.release();
  assert.equal(h.calls.filter(x => x[0] === "unsubscribe").length, 1);
  assert.equal(h.bridge.getStatus().subscriberCount, 0);
});

test("failed partial acquisition rolls back subscriptions already acquired", async () => {
  const calls = [];
  const transport = {
    async subscribe(channel) {
      calls.push(["subscribe", channel]);
      if (channel.endsWith("BSE%3AFAIL")) throw new Error("redis subscribe failed");
      return { async unsubscribe() { calls.push(["unsubscribe", channel]); } };
    },
  };
  const bridge = createMarketFeedFanoutEventBridge({ transport, fanout: { async dispatch() { return 0; } } });
  await assert.rejects(bridge.acquire(["NSE:OK", "BSE:FAIL"]), /redis subscribe failed/);
  assert.deepEqual(calls.map(x => x[0]), ["subscribe", "subscribe", "unsubscribe"]);
  assert.equal(bridge.getStatus().channelCount, 0);
});

test("close drains subscriptions and rejects future acquisitions", async () => {
  const h = harness();
  await h.bridge.acquire(["NSE:ABC"]);
  assert.equal(await h.bridge.close(), true);
  assert.equal(await h.bridge.close(), false);
  assert.equal(h.bridge.getStatus().closed, true);
  assert.equal(h.calls.filter(x => x[0] === "unsubscribe").length, 1);
  await assert.rejects(h.bridge.acquire(["NSE:XYZ"]), TypeError);
});

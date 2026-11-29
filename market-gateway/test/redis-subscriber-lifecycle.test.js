"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createRedisSubscriberLifecycle } = require("../lib/redis-subscriber-lifecycle");

function harness(overrides = {}) {
  const client = new EventEmitter();
  client.isReady = false;
  const calls = [];
  const lifecycle = createRedisSubscriberLifecycle({
    client,
    ensureSubscription: async ({ generation, isCurrent }) => {
      calls.push(["subscribe", generation]);
      assert.equal(isCurrent(), true);
    },
    markUnavailable: (reason, generation) => calls.push(["unavailable", reason, generation]),
    markReady: (generation) => calls.push(["ready", generation]),
    onError: (error) => calls.push(["error", error.message]),
    ...overrides,
  });
  return { client, lifecycle, calls };
}

test("initial ready creates exactly one subscription for its generation", async () => {
  const h = harness();
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  assert.deepEqual(h.calls.filter((x) => x[0] === "subscribe"), [["subscribe", 0]]);
  assert.equal(h.lifecycle.getStatus().state, "ready");
});

test("duplicate ready events do not duplicate subscription", async () => {
  const h = harness();
  await h.lifecycle.start();
  h.client.emit("ready");
  h.client.emit("ready");
  await h.lifecycle.onReady();
  assert.equal(h.calls.filter((x) => x[0] === "subscribe").length, 1);
});

test("disconnect invalidates old generation and blocks dispatch until ready", async () => {
  const h = harness();
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  const old = h.lifecycle.getStatus().generation;
  h.client.emit("end");
  assert.equal(h.lifecycle.isCurrentGeneration(old), false);
  let dispatched = false;
  assert.equal(await h.lifecycle.dispatchIfCurrent(old, async () => { dispatched = true; }), false);
  assert.equal(dispatched, false);
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
});

test("reconnect ready creates one new generation subscription", async () => {
  const h = harness();
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  const old = h.lifecycle.getStatus().generation;
  h.client.emit("reconnecting");
  assert.equal(h.lifecycle.getStatus().state, "reconnecting");
  assert.equal(h.lifecycle.getStatus().generation, old + 1);
  h.client.emit("end");
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
  assert.equal(h.lifecycle.getStatus().generation, old + 1);
  h.client.emit("ready");
  await h.lifecycle.onReady();
  assert.deepEqual(h.calls.filter((x) => x[0] === "subscribe"), [
    ["subscribe", 0], ["subscribe", 1],
  ]);
  assert.equal(h.lifecycle.getStatus().state, "ready");
});

test("late subscription completion from an old generation cannot restore ready state", async () => {
  let finish;
  const h = harness({
    ensureSubscription: () => new Promise((resolve) => { finish = resolve; }),
  });
  await h.lifecycle.start();
  const pending = h.lifecycle.onReady();
  await Promise.resolve();
  h.client.emit("end");
  finish();
  await pending;
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
  assert.equal(h.lifecycle.getStatus().subscribedGeneration, -1);
});

test("subscription error stays degraded and reports failure", async () => {
  const h = harness({ ensureSubscription: async () => { throw new Error("subscribe failed"); } });
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  assert.equal(h.lifecycle.getStatus().state, "degraded");
  assert.ok(h.calls.some((x) => x[0] === "error" && x[1] === "subscribe failed"));
});

test("stop removes only lifecycle listeners and closes only when ownership is explicit", async () => {
  const h = harness();
  let quit = 0;
  h.client.quit = async () => { quit += 1; };
  const unrelated = () => {};
  h.client.on("ready", unrelated);
  await h.lifecycle.start();
  assert.equal(await h.lifecycle.stop(), true);
  assert.equal(await h.lifecycle.stop(), false);
  assert.equal(quit, 0);
  assert.equal(h.client.listeners("ready").includes(unrelated), true);
});

test("owned client is closed once on shutdown", async () => {
  const h = harness({ closeOwnedClient: true });
  let quit = 0;
  h.client.quit = async () => { quit += 1; };
  await h.lifecycle.start();
  await h.lifecycle.stop();
  assert.equal(quit, 1);
});

test("shutdown drains an in-flight subscription before closing an owned client", async () => {
  let finish;
  let quit = 0;
  const h = harness({
    closeOwnedClient: true,
    ensureSubscription: () => new Promise((resolve) => { finish = resolve; }),
  });
  h.client.quit = async () => { quit += 1; };
  await h.lifecycle.start();
  const connecting = h.lifecycle.onReady();
  await Promise.resolve();
  const stopping = h.lifecycle.stop();
  assert.equal(quit, 0);
  finish();
  await connecting;
  await stopping;
  assert.equal(quit, 1);
  assert.equal(h.lifecycle.getStatus().state, "stopped");
});


test("client error event is reported without shadowing subscription failure reporting", async () => {
  const h = harness({
    ensureSubscription: async () => { throw new Error("subscribe failed"); },
  });
  await h.lifecycle.start();
  h.client.emit("error", new Error("client transport error"));
  h.client.emit("ready");
  await h.lifecycle.onReady();
  assert.ok(h.calls.some((x) => x[0] === "error" && x[1] === "client transport error"));
  assert.ok(h.calls.some((x) => x[0] === "error" && x[1] === "subscribe failed"));
  assert.equal(h.lifecycle.getStatus().state, "degraded");
});


test("external overflow invalidation marks feed unavailable and invalidates generation once", async () => {
  const h = harness();
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  const current = h.lifecycle.getStatus().generation;

  assert.equal(h.lifecycle.invalidate("market_feed_queue_overflow"), true);
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
  assert.equal(h.lifecycle.getStatus().generation, current + 1);
  assert.equal(h.lifecycle.isCurrentGeneration(current), false);
  assert.equal(h.lifecycle.invalidate("market_feed_queue_overflow"), false);
  assert.equal(h.lifecycle.getStatus().generation, current + 1);
  assert.deepEqual(h.calls.filter((x) => x[0] === "unavailable").at(-1), [
    "unavailable", "market_feed_queue_overflow", current + 1,
  ]);
});



test("end during a reconnect subscription invalidates its late completion", async () => {
  let finishReconnectSubscription;
  const subscriptions = [];
  const h = harness({
    ensureSubscription: ({ generation, isCurrent }) => {
      subscriptions.push(generation);
      if (generation === 0) return Promise.resolve();
      return new Promise((resolve) => { finishReconnectSubscription = resolve; });
    },
  });
  await h.lifecycle.start();
  h.client.emit("ready");
  await h.lifecycle.onReady();
  h.client.emit("reconnecting");
  const reconnecting = h.lifecycle.onReady();
  await Promise.resolve();
  assert.equal(h.lifecycle.getStatus().state, "subscribing");
  const reconnectGeneration = h.lifecycle.getStatus().generation;
  h.client.emit("end");
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
  assert.equal(h.lifecycle.getStatus().generation, reconnectGeneration + 1);
  finishReconnectSubscription();
  await reconnecting;
  assert.equal(h.lifecycle.getStatus().state, "unavailable");
  assert.equal(h.lifecycle.getStatus().subscribedGeneration, -1);
  assert.deepEqual(subscriptions, [0, reconnectGeneration]);
});

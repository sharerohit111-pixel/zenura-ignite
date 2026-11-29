"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createOptionalMarketFeedRuntime } = require("../lib/optional-market-feed-runtime");

function fakeRedisFactory({ failConnect = false } = {}) {
  const channels = new Map();
  const values = new Map();
  const sets = new Map();
  const clients = [];
  function factory() {
    const client = new EventEmitter();
    client.isReady = false;
    client.destroyed = false;
    client.duplicate = () => factory();
    client.connect = async () => {
      if (failConnect) throw Object.assign(new Error("unreachable"), { code: "ECONNREFUSED" });
      client.isReady = true;
    };
    client.publish = async (channel, message) => {
      for (const callback of channels.get(channel) || []) callback(message);
      return (channels.get(channel) || []).length;
    };
    client.subscribe = async (channel, callback) => {
      let group = channels.get(channel);
      if (!group) channels.set(channel, group = new Set());
      group.add(callback);
    };
    client.unsubscribe = async channel => channels.delete(channel);
    client.set = async (key, value, options = {}) => { values.set(key, { value, expiresAtMs: Date.now() + (options.PX || 60000) }); return "OK"; };
    client.getDel = async key => { const entry = values.get(key); values.delete(key); return entry && entry.expiresAtMs > Date.now() ? entry.value : null; };
    client.del = async key => Number(values.delete(key) || sets.delete(key));
    client.sAdd = async (key, member) => { let set = sets.get(key); if (!set) sets.set(key, set = new Set()); const size = set.size; set.add(member); return set.size - size; };
    client.sMembers = async key => [...(sets.get(key) || [])];
    client.sRem = async (key, member) => { const set = sets.get(key); if (!set) return 0; const removed = set.delete(member) ? 1 : 0; if (!set.size) sets.delete(key); return removed; };
    client.pExpire = async () => true;
    client.close = async () => { client.isReady = false; };
    client.destroy = () => { client.destroyed = true; client.isReady = false; };
    clients.push(client);
    return client;
  }
  return { createRedisClient: factory, clients };
}

test("missing REDIS_URL selects in-memory transport without loading Redis", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  const received = [];
  await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  await runtime.publish("s-trade:market-data:ABC", { price: 100 });
  assert.deepEqual(received, [{ price: 100 }]);
  assert.deepEqual(runtime.getStatus(), {
    mode: "memory", redisConfigured: false, redisReady: false,
    fallbackReason: "redis_url_missing", closed: false,
  });
  await runtime.close();
});

test("configured Redis URL uses Redis publisher and subscriber", async () => {
  const fake = fakeRedisFactory();
  const runtime = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://redis.example.test:6380",
    createRedisClient: fake.createRedisClient,
  });
  const received = [];
  await runtime.ready();
  assert.equal(runtime.getStatus().mode, "redis");
  assert.equal(fake.clients.length, 2);
  await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  await runtime.publish("s-trade:market-data:ABC", { price: 101 });
  assert.deepEqual(received, [{ price: 101 }]);
  await runtime.close();
});

test("Redis connection failure falls back to process-local Map transport", async () => {
  const fake = fakeRedisFactory({ failConnect: true });
  const runtime = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://unreachable.example.test",
    createRedisClient: fake.createRedisClient,
  });
  const received = [];
  await runtime.ready();
  assert.equal(runtime.getStatus().mode, "memory");
  assert.equal(runtime.getStatus().redisConfigured, true);
  assert.equal(runtime.getStatus().fallbackReason, "ECONNREFUSED");
  await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  await runtime.publish("s-trade:market-data:ABC", { price: 102 });
  assert.deepEqual(received, [{ price: 102 }]);
  await runtime.close();
});

test("Redis subscriber failure switches existing subscriptions to memory fallback", async () => {
  const fake = fakeRedisFactory();
  const runtime = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://redis.example.test",
    createRedisClient: fake.createRedisClient,
  });
  const received = [];
  await runtime.ready();
  await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  fake.clients[1].emit("error", Object.assign(new Error("socket lost"), { code: "ECONNRESET" }));
  assert.equal(runtime.getStatus().mode, "memory");
  await runtime.publish("s-trade:market-data:ABC", { price: 103 });
  assert.deepEqual(received, [{ price: 103 }]);
  await runtime.close();
});

test("unsubscribe removes local fallback listener and close is idempotent", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  const received = [];
  const sub = await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  assert.equal(await sub.unsubscribe(), true);
  assert.equal(await sub.unsubscribe(), false);
  await runtime.publish("s-trade:market-data:ABC", { price: 104 });
  assert.deepEqual(received, []);
  assert.equal(await runtime.close(), true);
  assert.equal(await runtime.close(), false);
});

test("Redis clients that lose readiness fall back before publishing", async () => {
  const fake = fakeRedisFactory();
  const runtime = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://redis.example.test",
    createRedisClient: fake.createRedisClient,
  });
  const received = [];
  await runtime.ready();
  await runtime.subscribe("s-trade:market-data:ABC", event => received.push(event));
  fake.clients[0].isReady = false;
  fake.clients[1].isReady = false;
  await runtime.publish("s-trade:market-data:ABC", { price: 105 });
  assert.equal(runtime.getStatus().mode, "memory");
  assert.deepEqual(received, [{ price: 105 }]);
  await runtime.close();
});

test("runtime store uses Redis atomic getDel and set membership when configured", async () => {
  const fake = fakeRedisFactory();
  const runtime = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://redis.example.test",
    createRedisClient: fake.createRedisClient,
  });
  await runtime.ready();
  await runtime.set("ticket:1", "value", 5000);
  await runtime.sAdd("principal:1", "ticket:1");
  assert.deepEqual(await runtime.sMembers("principal:1"), ["ticket:1"]);
  assert.equal(await runtime.getDel("ticket:1"), "value");
  assert.equal(await runtime.getDel("ticket:1"), null);
  assert.equal(await runtime.sRem("principal:1", "ticket:1"), 1);
  assert.equal(await runtime.pExpire("principal:1", 5000), true);
  await runtime.close();
});

test("runtime store uses Map and Set fallback without REDIS_URL", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  await runtime.set("ticket:1", "value", 5000);
  await runtime.sAdd("principal:1", "ticket:1");
  assert.deepEqual(await runtime.sMembers("principal:1"), ["ticket:1"]);
  assert.equal(await runtime.getDel("ticket:1"), "value");
  assert.equal(await runtime.getDel("ticket:1"), null);
  assert.equal(await runtime.sRem("principal:1", "ticket:1"), 1);
  assert.equal(await runtime.del("principal:1"), 0);
  await runtime.close();
});

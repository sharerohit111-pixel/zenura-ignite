"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createOptionalMarketFeedRuntime } = require("../lib/optional-market-feed-runtime");
const { createRuntimeMarketFeedWebSocketTicketStore } = require("../lib/market-feed-websocket-ticket-store");

function makeRedisFactory(shared) {
  function factory() {
    const client = new EventEmitter();
    client.isReady = false;
    client.duplicate = () => factory();
    client.connect = async () => { client.isReady = true; };
    client.publish = async () => 0;
    client.subscribe = async () => {};
    client.set = async (key, value, options = {}) => {
      shared.values.set(key, { value, expiresAtMs: Date.now() + (options.PX || 60_000) });
      return "OK";
    };
    client.getDel = async key => {
      const entry = shared.values.get(key);
      shared.values.delete(key);
      return entry && entry.expiresAtMs > Date.now() ? entry.value : null;
    };
    client.del = async key => Number(shared.values.delete(key) || shared.sets.delete(key));
    client.sAdd = async (key, member) => {
      let group = shared.sets.get(key);
      if (!group) shared.sets.set(key, group = new Set());
      const size = group.size;
      group.add(member);
      return group.size - size;
    };
    client.sMembers = async key => [...(shared.sets.get(key) || [])];
    client.sRem = async (key, member) => {
      const group = shared.sets.get(key);
      if (!group) return 0;
      const removed = group.delete(member) ? 1 : 0;
      if (!group.size) shared.sets.delete(key);
      return removed;
    };
    client.pExpire = async (key, ttlMs) => {
      const group = shared.sets.get(key);
      if (!group) return false;
      shared.setExpiries.set(key, Date.now() + ttlMs);
      return true;
    };
    client.close = async () => { client.isReady = false; };
    client.destroy = () => { client.isReady = false; };
    return client;
  }
  return factory;
}

function bytesSequence() {
  let next = 1;
  return () => Buffer.alloc(32, next++);
}

test("runtime ticket store uses Map fallback and consumes each ticket exactly once", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  const store = createRuntimeMarketFeedWebSocketTicketStore({
    runtime, clock: () => 10_000, randomBytes: bytesSequence(),
  });
  const issued = await store.issue({
    userId: "user-1", tenantId: "tenant-1", providerId: "fyers",
    instruments: ["NSE:AAA"],
  });
  const ticket = await store.consume(issued.ticket);
  assert.equal(ticket.userId, "user-1");
  assert.equal(ticket.tenantId, "tenant-1");
  assert.equal(ticket.providerId, "fyers");
  assert.deepEqual(ticket.instruments, ["NSE:AAA"]);
  assert.equal(await store.consume(issued.ticket), null);
  assert.equal(store.getStatus().mode, "memory");
  assert.equal(store.getStatus().distributed, false);
  await runtime.close();
});

test("Redis ticket issued by one gateway instance is consumed once by another", async () => {
  const shared = { values: new Map(), sets: new Map(), setExpiries: new Map() };
  const createRedisClient = makeRedisFactory(shared);
  const runtimeA = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://shared-redis.example.test", createRedisClient,
  });
  const runtimeB = createOptionalMarketFeedRuntime({
    redisUrl: "rediss://shared-redis.example.test", createRedisClient,
  });
  const storeA = createRuntimeMarketFeedWebSocketTicketStore({
    runtime: runtimeA, clock: () => 20_000, randomBytes: bytesSequence(),
  });
  const storeB = createRuntimeMarketFeedWebSocketTicketStore({
    runtime: runtimeB, clock: () => 20_000, randomBytes: bytesSequence(),
  });
  const issued = await storeA.issue({
    userId: "user-2", tenantId: "tenant-2", providerId: "upstox",
    instruments: ["NSE:AAA", "BSE:BBB"],
  });
  assert.equal(storeA.getStatus().distributed, true);
  const consumed = await storeB.consume(issued.ticket);
  assert.equal(consumed.userId, "user-2");
  assert.deepEqual(consumed.instruments, ["NSE:AAA", "BSE:BBB"]);
  assert.equal(await storeA.consume(issued.ticket), null);
  await Promise.all([runtimeA.close(), runtimeB.close()]);
});

test("ticket revocation removes every outstanding ticket for the user and tenant", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  const store = createRuntimeMarketFeedWebSocketTicketStore({
    runtime, clock: () => 30_000, randomBytes: bytesSequence(),
  });
  const a = await store.issue({ userId: "u", tenantId: "t", providerId: "upstox", instruments: ["NSE:A"] });
  const b = await store.issue({ userId: "u", tenantId: "t", providerId: "angelone", instruments: ["BSE:B"] });
  const other = await store.issue({ userId: "u", tenantId: "other", providerId: "fyers", instruments: ["NSE:C"] });
  assert.equal(await store.revokePrincipal({ userId: "u", tenantId: "t" }), 2);
  assert.equal(await store.consume(a.ticket), null);
  assert.equal(await store.consume(b.ticket), null);
  assert.equal((await store.consume(other.ticket)).tenantId, "other");
  await runtime.close();
});

test("runtime ticket store enforces per-principal ticket capacity", async () => {
  const runtime = createOptionalMarketFeedRuntime({ redisUrl: "" });
  const store = createRuntimeMarketFeedWebSocketTicketStore({
    runtime, clock: () => 40_000, randomBytes: bytesSequence(), maxTickets: 1,
  });
  await store.issue({ userId: "u", tenantId: "t", providerId: "upstox", instruments: ["NSE:A"] });
  await assert.rejects(
    store.issue({ userId: "u", tenantId: "t", providerId: "fyers", instruments: ["NSE:B"] }),
    { code: "market_feed_ticket_capacity" },
  );
  await runtime.close();
});

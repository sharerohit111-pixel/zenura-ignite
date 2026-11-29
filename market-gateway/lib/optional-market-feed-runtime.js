"use strict";

const DEFAULT_CHANNEL_PREFIX = "s-trade:market-data:";
const DEFAULT_CONNECT_TIMEOUT_MS = 2500;

function createMemoryTransport() {
  const listeners = new Map();
  let closed = false;

  return Object.freeze({
    mode: "memory",
    async publish(channel, event) {
      if (closed) throw Object.assign(new Error("Market-feed transport is closed."), { code: "market_feed_transport_closed" });
      const targets = [...(listeners.get(channel) || [])];
      for (const listener of targets) {
        try { await listener(event); } catch (_) {}
      }
      return targets.length;
    },
    async subscribe(channel, listener) {
      if (closed || typeof channel !== "string" || !channel || typeof listener !== "function") {
        throw new TypeError("A live transport and valid channel listener are required.");
      }
      let group = listeners.get(channel);
      if (!group) listeners.set(channel, group = new Set());
      group.add(listener);
      let active = true;
      return Object.freeze({
        async unsubscribe() {
          if (!active) return false;
          active = false;
          group.delete(listener);
          if (!group.size) listeners.delete(channel);
          return true;
        },
      });
    },
    getStatus() {
      return Object.freeze({ mode: "memory", closed, channelCount: listeners.size });
    },
    async close() {
      if (closed) return false;
      closed = true;
      listeners.clear();
      return true;
    },
  });
}

function createOptionalMarketFeedRuntime({
  redisUrl = process.env.REDIS_URL,
  createRedisClient,
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  logger = () => {},
} = {}) {
  if (typeof logger !== "function" || !Number.isSafeInteger(connectTimeoutMs) ||
      connectTimeoutMs < 100 || connectTimeoutMs > 30_000) {
    throw new TypeError("Market-feed runtime configuration is invalid.");
  }

  const memory = createMemoryTransport();
  const subscriptions = new Map();
  const memoryHandles = new Map();
  const redisSubscribed = new Set();
  let publisher = null;
  let subscriber = null;
  let mode = "memory";
  let closed = false;
  let fallbackReason = redisUrl ? "redis_connecting" : "redis_url_missing";
  let readyPromise;

  function log(event, details = {}) {
    try { logger(event, Object.freeze({ ...details })); } catch (_) {}
  }

  function deliverLocal(channel, event) {
    for (const handler of [...(subscriptions.get(channel) || [])]) {
      Promise.resolve().then(() => handler(event)).catch(() => {});
    }
  }

  function bindMemory(channel, handler) {
    if (memoryHandles.has(handler)) return;
    memory.subscribe(channel, handler).then(handle => {
      if (closed || mode !== "memory" || !subscriptions.get(channel)?.has(handler)) {
        return handle.unsubscribe();
      }
      memoryHandles.set(handler, handle);
    }).catch(() => {});
  }

  function switchToMemory(reason) {
    if (closed) return;
    mode = "memory";
    fallbackReason = reason || "redis_unavailable";
    redisSubscribed.clear();
    for (const [channel, handlers] of subscriptions) {
      for (const handler of handlers) bindMemory(channel, handler);
    }
    log("market_feed_transport_fallback", { reason: fallbackReason });
    for (const client of [publisher, subscriber]) {
      if (!client) continue;
      try {
        if (typeof client.destroy === "function") client.destroy();
        else if (typeof client.disconnect === "function") void client.disconnect();
      } catch (_) {}
    }
    publisher = null;
    subscriber = null;
  }

  async function subscribeRedisChannel(channel) {
    if (mode !== "redis" || !subscriber?.isReady || redisSubscribed.has(channel)) return;
    await subscriber.subscribe(channel, message => {
      let event;
      try { event = JSON.parse(message); } catch (_) { return; }
      deliverLocal(channel, event);
    });
    redisSubscribed.add(channel);
  }

  async function connectRedis() {
    if (!redisUrl || !String(redisUrl).trim()) return;
    let timer;
    try {
      const factory = createRedisClient || require("redis").createClient;
      publisher = factory({
        url: String(redisUrl).trim(),
        socket: {
          connectTimeout: connectTimeoutMs,
          reconnectStrategy: retries => retries < 2 ? Math.min(250 * (retries + 1), 500) : false,
        },
      });
      publisher.on?.("error", error => {
        log("market_feed_redis_error", { code: error?.code || "redis_error" });
        if (mode === "redis") switchToMemory("redis_connection_lost");
      });
      subscriber = publisher.duplicate();
      subscriber.on?.("error", error => {
        log("market_feed_redis_subscriber_error", { code: error?.code || "redis_subscriber_error" });
        if (mode === "redis") switchToMemory("redis_subscriber_lost");
      });

      await Promise.race([
        Promise.all([publisher.connect(), subscriber.connect()]),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(
            new Error("Redis connection timed out."), { code: "redis_connect_timeout" }
          )), connectTimeoutMs);
          timer.unref?.();
        }),
      ]);
      if (closed) return;
      mode = "redis";
      fallbackReason = null;
      for (const channel of subscriptions.keys()) await subscribeRedisChannel(channel);
      log("market_feed_redis_ready");
    } catch (error) {
      switchToMemory(error?.code || "redis_unavailable");
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function ready() {
    if (!readyPromise) readyPromise = connectRedis();
    return readyPromise;
  }

  async function publish(channel, event) {
    await ready();
    if (closed) throw Object.assign(new Error("Market-feed transport is closed."), { code: "market_feed_transport_closed" });
    if (mode === "redis" && (!publisher?.isReady || !subscriber?.isReady)) {
      switchToMemory("redis_not_ready");
    }
    if (mode === "redis" && publisher?.isReady) {
      try {
        return await publisher.publish(channel, JSON.stringify(event));
      } catch (error) {
        switchToMemory(error?.code || "redis_publish_failed");
      }
    }
    return memory.publish(channel, event);
  }

  async function subscribe(channel, handler) {
    await ready();
    if (closed || typeof channel !== "string" || !channel || typeof handler !== "function") {
      throw new TypeError("A live transport and valid channel listener are required.");
    }
    let group = subscriptions.get(channel);
    if (!group) subscriptions.set(channel, group = new Set());
    group.add(handler);
    if (mode === "redis" && (!publisher?.isReady || !subscriber?.isReady)) {
      switchToMemory("redis_not_ready");
    }
    if (mode === "redis") {
      try {
        await subscribeRedisChannel(channel);
      } catch (error) {
        switchToMemory(error?.code || "redis_subscribe_failed");
      }
    }
    if (mode === "memory") bindMemory(channel, handler);
    let active = true;
    return Object.freeze({
      async unsubscribe() {
        if (!active) return false;
        active = false;
        const current = subscriptions.get(channel);
        current?.delete(handler);
        const memoryHandle = memoryHandles.get(handler);
        if (memoryHandle) {
          memoryHandles.delete(handler);
          await memoryHandle.unsubscribe();
        }
        if (current?.size === 0) {
          subscriptions.delete(channel);
          if (mode === "redis" && subscriber?.isReady && redisSubscribed.has(channel)) {
            try { await subscriber.unsubscribe(channel); } catch (_) { switchToMemory("redis_unsubscribe_failed"); }
            redisSubscribed.delete(channel);
          }
        }
        return true;
      },
    });
  }

  async function close() {
    if (closed) return false;
    closed = true;
    await memory.close();
    for (const client of [publisher, subscriber]) {
      if (!client) continue;
      try {
        if (typeof client.close === "function") await client.close();
        else if (typeof client.destroy === "function") client.destroy();
      } catch (_) {}
    }
    publisher = null;
    subscriber = null;
    subscriptions.clear();
    memoryHandles.clear();
    redisSubscribed.clear();
    return true;
  }

  function getStatus() {
    return Object.freeze({
      mode,
      redisConfigured: Boolean(redisUrl && String(redisUrl).trim()),
      redisReady: mode === "redis" && Boolean(publisher?.isReady && subscriber?.isReady),
      fallbackReason,
      closed,
    });
  }

  return Object.freeze({ ready, publish, subscribe, close, getStatus });
}

module.exports = {
  DEFAULT_CHANNEL_PREFIX,
  DEFAULT_CONNECT_TIMEOUT_MS,
  createMemoryTransport,
  createOptionalMarketFeedRuntime,
};

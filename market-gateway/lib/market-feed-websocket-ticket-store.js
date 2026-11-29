"use strict";

const crypto = require("node:crypto");

const PROVIDERS = new Set(["upstox", "fyers", "angelone"]);
const INSTRUMENT_ID = /^[A-Za-z0-9:_|.-]{1,160}$/;

function createMarketFeedWebSocketTicketStore({
  clock = () => Date.now(),
  randomBytes = crypto.randomBytes,
  ttlMs = 60_000,
  maxTickets = 10_000,
} = {}) {
  if (typeof clock !== "function" || typeof randomBytes !== "function" ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 5_000 || ttlMs > 120_000 ||
      !Number.isSafeInteger(maxTickets) || maxTickets < 1 || maxTickets > 100_000) {
    throw new TypeError("Market-feed ticket-store configuration is invalid.");
  }

  const tickets = new Map();

  function issue({ userId, tenantId, providerId, instruments }) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 160 ||
        typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 160 ||
        !PROVIDERS.has(providerId) || !Array.isArray(instruments) ||
        instruments.length < 1 || instruments.length > 50) {
      throw new TypeError("A verified principal, supported provider and bounded instrument list are required.");
    }
    const selected = [...new Set(instruments)];
    if (selected.length !== instruments.length ||
        selected.some(id => typeof id !== "string" || !INSTRUMENT_ID.test(id))) {
      throw new TypeError("Market-feed ticket instruments are invalid or duplicated.");
    }
    const now = clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Market-feed ticket clock is invalid.");
    for (const [key, value] of tickets) if (value.expiresAtMs <= now) tickets.delete(key);
    if (tickets.size >= maxTickets) {
      throw Object.assign(new Error("Market-feed ticket capacity has been reached."), {
        code: "market_feed_ticket_capacity", status: 503,
      });
    }
    const token = randomBytes(32).toString("hex");
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new TypeError("Ticket token generator returned an invalid token.");
    }
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAtMs = now + ttlMs;
    tickets.set(key, Object.freeze({
      userId, tenantId, providerId, instruments: Object.freeze(selected), expiresAtMs,
    }));
    return Object.freeze({ ticket: token, expiresAtMs });
  }

  function consume(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) return null;
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const value = tickets.get(key);
    if (!value) return null;
    tickets.delete(key);
    if (value.expiresAtMs <= clock()) return null;
    return value;
  }

  function revokePrincipal({ userId, tenantId }) {
    if (typeof userId !== "string" || typeof tenantId !== "string") {
      throw new TypeError("Both userId and tenantId are required for ticket revocation.");
    }
    let removed = 0;
    for (const [key, value] of tickets) {
      if (value.userId === userId && value.tenantId === tenantId) {
        tickets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  function getStatus() {
    return Object.freeze({ ticketCount: tickets.size, maxTickets, ttlMs });
  }

  return Object.freeze({ issue, consume, revokePrincipal, getStatus });
}


function createRuntimeMarketFeedWebSocketTicketStore({
  runtime,
  clock = () => Date.now(),
  randomBytes = crypto.randomBytes,
  ttlMs = 60_000,
  maxTickets = 10_000,
  keyPrefix = "s-trade:market-feed",
} = {}) {
  if (!runtime || !["set", "getDel", "del", "sAdd", "sMembers", "sRem", "pExpire"].every(name => typeof runtime[name] === "function") ||
      typeof clock !== "function" || typeof randomBytes !== "function" ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 5_000 || ttlMs > 120_000 ||
      !Number.isSafeInteger(maxTickets) || maxTickets < 1 || maxTickets > 100_000 ||
      typeof keyPrefix !== "string" || !/^[A-Za-z0-9:_-]{1,100}$/.test(keyPrefix)) {
    throw new TypeError("Runtime market-feed ticket-store configuration is invalid.");
  }

  function principalIndexKey(userId, tenantId) {
    const digest = crypto.createHash("sha256")
      .update(JSON.stringify([userId, tenantId])).digest("hex");
    return keyPrefix + ":principal:" + digest;
  }

  async function issue({ userId, tenantId, providerId, instruments }) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 160 ||
        typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 160 ||
        !PROVIDERS.has(providerId) || !Array.isArray(instruments) ||
        instruments.length < 1 || instruments.length > 50) {
      throw new TypeError("A verified principal, supported provider and bounded instrument list are required.");
    }
    const selected = [...new Set(instruments)];
    if (selected.length !== instruments.length ||
        selected.some(id => typeof id !== "string" || !INSTRUMENT_ID.test(id))) {
      throw new TypeError("Market-feed ticket instruments are invalid or duplicated.");
    }
    const now = clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Market-feed ticket clock is invalid.");
    const indexKey = principalIndexKey(userId, tenantId);
    const existing = await runtime.sMembers(indexKey);
    if (existing.length >= maxTickets) {
      throw Object.assign(new Error("Market-feed ticket capacity has been reached."), {
        code: "market_feed_ticket_capacity", status: 503,
      });
    }
    const token = randomBytes(32).toString("hex");
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new TypeError("Ticket token generator returned an invalid token.");
    }
    const ticketKey = keyPrefix + ":ticket:" + crypto.createHash("sha256").update(token).digest("hex");
    const expiresAtMs = now + ttlMs;
    const value = Object.freeze({
      userId, tenantId, providerId, instruments: Object.freeze(selected),
      expiresAtMs, indexKey,
    });
    try {
      await runtime.set(ticketKey, JSON.stringify(value), ttlMs);
      await runtime.sAdd(indexKey, ticketKey);
      await runtime.pExpire(indexKey, ttlMs);
    } catch (error) {
      try { await runtime.del(ticketKey); await runtime.sRem(indexKey, ticketKey); } catch (_) {}
      throw error;
    }
    return Object.freeze({ ticket: token, expiresAtMs });
  }

  async function consume(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) return null;
    const ticketKey = keyPrefix + ":ticket:" + crypto.createHash("sha256").update(token).digest("hex");
    const serialized = await runtime.getDel(ticketKey);
    if (typeof serialized !== "string") return null;
    let value;
    try { value = JSON.parse(serialized); } catch (_) { return null; }
    if (!value || typeof value.userId !== "string" || typeof value.tenantId !== "string" ||
        !PROVIDERS.has(value.providerId) || !Array.isArray(value.instruments) ||
        !Number.isSafeInteger(value.expiresAtMs) || value.expiresAtMs <= clock() ||
        typeof value.indexKey !== "string") return null;
    await runtime.sRem(value.indexKey, ticketKey);
    return Object.freeze({
      userId: value.userId,
      tenantId: value.tenantId,
      providerId: value.providerId,
      instruments: Object.freeze(value.instruments),
      expiresAtMs: value.expiresAtMs,
    });
  }

  async function revokePrincipal({ userId, tenantId }) {
    if (typeof userId !== "string" || typeof tenantId !== "string") {
      throw new TypeError("Both userId and tenantId are required for ticket revocation.");
    }
    const indexKey = principalIndexKey(userId, tenantId);
    const keys = await runtime.sMembers(indexKey);
    await Promise.all(keys.map(key => runtime.del(key)));
    await runtime.del(indexKey);
    return keys.length;
  }

  function getStatus() {
    const runtimeStatus = typeof runtime.getStatus === "function" ? runtime.getStatus() : {};
    return Object.freeze({
      mode: runtimeStatus.mode || "unknown",
      distributed: runtimeStatus.mode === "redis",
      maxTickets,
      ttlMs,
    });
  }

  return Object.freeze({ issue, consume, revokePrincipal, getStatus });
}

module.exports = { createMarketFeedWebSocketTicketStore, createRuntimeMarketFeedWebSocketTicketStore, PROVIDERS };

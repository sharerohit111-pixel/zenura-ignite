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

module.exports = { createMarketFeedWebSocketTicketStore, PROVIDERS };

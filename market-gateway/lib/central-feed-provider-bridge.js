"use strict";

const PROVIDERS = new Set(["upstox", "fyers", "angelone"]);

function fail(message, code = "provider_stream_bridge_failed", status = 503) {
  throw Object.assign(new Error(message), { code, status });
}

function validatePrincipal(principal) {
  if (!principal || typeof principal.userId !== "string" || !principal.userId.trim() ||
      (principal.tenantId !== undefined && (typeof principal.tenantId !== "string" || !principal.tenantId.trim()))) {
    throw new TypeError("A verified user and tenant principal is required.");
  }
  return Object.freeze({ userId: principal.userId, tenantId: principal.tenantId || principal.userId });
}

function createCentralFeedProviderBridge({ adapter, attachStream, maxInstruments = 50 } = {}) {
  if (!adapter || !PROVIDERS.has(adapter.providerId) ||
      typeof adapter.getHealth !== "function" || typeof adapter.openStream !== "function" ||
      typeof attachStream !== "function" ||
      !Number.isSafeInteger(maxInstruments) || maxInstruments < 1 || maxInstruments > 500) {
    throw new TypeError("Central-feed provider bridge dependencies or bounds are invalid.");
  }

  async function getHealth() {
    return adapter.getHealth();
  }

  async function openStream({ principal, userId, tenantId, instruments, onEvent, onError } = {}) {
    const boundPrincipal = validatePrincipal(principal || { userId, tenantId });
    if (!Array.isArray(instruments) || instruments.length < 1 ||
        instruments.length > maxInstruments || typeof onEvent !== "function" ||
        typeof onError !== "function") {
      throw new TypeError("Central-feed stream requires bounded instruments and event callbacks.");
    }
    const seen = new Set();
    const selected = instruments.map(item => {
      if (!item || typeof item.instrumentId !== "string" ||
          !/^[A-Za-z0-9:_|.-]{1,160}$/.test(item.instrumentId) ||
          !["NSE", "BSE"].includes(item.exchange) || seen.has(item.instrumentId) ||
          typeof item.entitlementReference !== "string" || !item.entitlementReference.trim()) {
        throw new TypeError("Each bridged instrument requires a unique canonical identity and entitlement reference.");
      }
      seen.add(item.instrumentId);
      return Object.freeze({
        instrumentId: item.instrumentId,
        exchange: item.exchange,
        entitlementReference: item.entitlementReference,
      });
    });

    let closed = false;
    const opened = [];
    async function closeOpened() {
      const current = opened.splice(0).reverse();
      await Promise.allSettled(current.map(async entry => {
        try { await entry.close(); } catch (_) {}
      }));
    }

    try {
      for (const item of selected) {
        if (closed) break;
        const providerStream = await adapter.openStream({
          ...item,
          principal: boundPrincipal,
          userId: boundPrincipal.userId,
          tenantId: boundPrincipal.tenantId,
        });
        if (!providerStream || providerStream.providerId !== adapter.providerId ||
            providerStream.instrumentId !== item.instrumentId ||
            providerStream.exchange !== item.exchange ||
            providerStream.entitlementReference !== item.entitlementReference ||
            !providerStream.stream || typeof providerStream.stream.close !== "function") {
          if (providerStream?.stream && typeof providerStream.stream.close === "function") {
            try { await providerStream.stream.close(); } catch (_) {}
          }
          fail("Per-instrument provider adapter returned an incorrectly bound stream.", "invalid_provider_stream", 502);
        }

        let attached;
        try {
          attached = await attachStream({
            providerId: adapter.providerId,
            principal: boundPrincipal,
            instrument: item,
            stream: providerStream.stream,
            onEvent(event) {
              if (closed) return false;
              if (!event || typeof event !== "object" || Array.isArray(event) ||
                  event.providerId !== adapter.providerId ||
                  event.instrumentId !== item.instrumentId ||
                  event.exchange !== item.exchange ||
                  (event.userId !== undefined && event.userId !== boundPrincipal.userId) ||
                  (event.tenantId !== undefined && event.tenantId !== boundPrincipal.tenantId)) {
                onError(Object.assign(new Error("Provider stream event identity does not match its bound session."), {
                  code: "market_feed_principal_mismatch", status: 403,
                }));
                return false;
              }
              return onEvent(Object.freeze({
                ...event,
                userId: boundPrincipal.userId,
                tenantId: boundPrincipal.tenantId,
                providerId: adapter.providerId,
                instrumentId: item.instrumentId,
                exchange: item.exchange,
                entitlementReference: item.entitlementReference,
              }));
            },
            onError,
          });
        } catch (error) {
          try { await providerStream.stream.close(); } catch (_) {}
          throw error;
        }
        if (!attached || typeof attached.close !== "function") {
          try { await providerStream.stream.close(); } catch (_) {}
          fail("Provider stream attachment must return close().", "invalid_provider_stream", 502);
        }
        opened.push({
          close: async () => {
            try { await attached.close(); }
            finally { await providerStream.stream.close(); }
          },
        });
      }
      if (closed || opened.length !== selected.length) {
        await closeOpened();
        fail("Provider stream startup was interrupted.", "provider_stream_start_interrupted");
      }
    } catch (error) {
      await closeOpened();
      throw error;
    }

    return Object.freeze({
      async close() {
        if (closed) return false;
        closed = true;
        await closeOpened();
        return true;
      },
    });
  }

  return Object.freeze({ providerId: adapter.providerId, getHealth, openStream });
}

module.exports = { PROVIDERS, createCentralFeedProviderBridge };

"use strict";

const { normalizeMarketDataSnapshot } = require("./market-data-provider-contract");
const { isEncryptedTokenEnvelope } = require("./upstox-token-crypto");

const MAX_INSTRUMENTS = 500;
const BROKER_CONNECTION_NAMES = Object.freeze({
  upstox: "upstox",
  fyers: "fyers",
  angelone: "angel_one",
});

function createUserBrokerSessionEntitlementResolver({ serviceDb, env = process.env, clock = () => Date.now() }) {
  if (!serviceDb || typeof serviceDb.from !== "function" ||
      typeof clock !== "function") {
    throw new TypeError("A service database client and clock are required for broker-session entitlement.");
  }

  return async function resolveUserBrokerSessionEntitlement({ principal, userId, providerId }) {
    const authenticatedUserId = principal && principal.userId;
    if (typeof authenticatedUserId !== "string" || !authenticatedUserId.trim() ||
        authenticatedUserId !== userId || env.ENABLE_USER_BROKER_FEEDS !== "true") return null;
    const brokerName = BROKER_CONNECTION_NAMES[providerId];
    if (!brokerName) return null;

    const { data, error } = await serviceDb.from("broker_connections")
      .select("*")
      .eq("user_id", authenticatedUserId)
      .eq("broker_name", brokerName)
      .maybeSingle();
    if (error || !data) return null;

    const status = data.status ?? data.connection_status;
    const expiry = data.token_expires_at ?? data.expires_at ?? data.expiresAtMs;
    const expiryMs = typeof expiry === "number" ? expiry :
      (typeof expiry === "string" ? Date.parse(expiry) : NaN);
    // Broker OAuth/session routers persist the encrypted credential in
    // access_token_ciphertext. Accept that canonical column as well as the
    // legacy aliases used by older connection records.
    const hasCanonicalCiphertext = data.access_token_ciphertext !== undefined && data.access_token_ciphertext !== null;
    const hasEncryptedSession = hasCanonicalCiphertext
      ? isEncryptedTokenEnvelope(data.access_token_ciphertext)
      : [
        data.token_ciphertext, data.encrypted_access_token,
        data.encrypted_session, data.session_ciphertext,
      ].some((value) => typeof value === "string" ? value.trim().length > 0 : isEncryptedTokenEnvelope(value));
    if (status !== "connected" || !Number.isFinite(expiryMs) ||
        expiryMs <= clock() || !hasEncryptedSession) return null;

    const connectionId = typeof data.id === "string" && data.id.trim()
      ? data.id.trim()
      : brokerName + ":" + authenticatedUserId;
    return Object.freeze({
      mode: "per_user_broker_session",
      approved: true,
      paperTradingAllowed: true,
      redistributionAllowed: false,
      reference: "broker-session:" + connectionId,
    });
  };
}

const MAX_PENDING_EVENTS = 1000;
const INSTRUMENT_ID = /^[A-Za-z0-9:_|.-]{1,160}$/;

function fail(message, code = "central_feed_unavailable", status = 503) {
  throw Object.assign(new Error(message), { code, status });
}

function validateInstrumentList(instruments) {
  if (!Array.isArray(instruments) || instruments.length === 0 ||
      instruments.length > MAX_INSTRUMENTS) {
    throw new TypeError("A non-empty bounded central-feed instrument list is required.");
  }
  const seen = new Set();
  return Object.freeze(instruments.map((item) => {
    if (!item || typeof item !== "object" ||
        typeof item.instrumentId !== "string" || !INSTRUMENT_ID.test(item.instrumentId) ||
        !["NSE", "BSE"].includes(item.exchange) || seen.has(item.instrumentId)) {
      throw new TypeError("Central-feed instrument identity is invalid or duplicated.");
    }
    seen.add(item.instrumentId);
    return Object.freeze({ instrumentId: item.instrumentId, exchange: item.exchange });
  }));
}

function validateFeedPrincipal(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.userId !== "string" || !value.userId.trim() || value.userId.length > 160 ||
      typeof value.tenantId !== "string" || !value.tenantId.trim() || value.tenantId.length > 160) {
    throw new TypeError("A verified user and tenant principal is required for a provider feed.");
  }
  return Object.freeze({ userId: value.userId, tenantId: value.tenantId });
}

function validEntitlement(value) {
  return !!value && value.approved === true &&
    value.paperTradingAllowed === true &&
    value.redistributionAllowed === true &&
    typeof value.reference === "string" && value.reference.trim().length > 0 &&
    typeof value.rightsApprovalReference === "string" && value.rightsApprovalReference.trim().length > 0 &&
    typeof value.regulatoryApprovalReference === "string" && value.regulatoryApprovalReference.trim().length > 0;
}

function createCentralMarketFeed({
  provider,
  principal,
  instruments,
  transport,
  assertRightsApproved,
  resolveProviderEntitlement,
  entitlementMode = "shared_vendor",
  resolveUserBrokerSessionEntitlement,
  clock = () => Date.now(),
  maxPendingEvents = MAX_PENDING_EVENTS,
  onStatus = () => {},
}) {
  const selected = validateInstrumentList(instruments);
  const feedPrincipal = validateFeedPrincipal(principal);
  if (!provider || typeof provider.providerId !== "string" ||
      typeof provider.getHealth !== "function" || typeof provider.openStream !== "function") {
    throw new TypeError("Central feed source must expose providerId, getHealth() and openStream().");
  }
  if (!transport || typeof transport.publish !== "function") {
    throw new TypeError("Central feed transport must expose publish(channel, event).");
  }
  const privateBrokerSessionMode = entitlementMode === "per_user_broker_session";
  if ((!privateBrokerSessionMode && typeof assertRightsApproved !== "function") ||
      (privateBrokerSessionMode && typeof resolveUserBrokerSessionEntitlement !== "function") ||
      (!privateBrokerSessionMode && typeof resolveProviderEntitlement !== "function") ||
      typeof clock !== "function" || typeof onStatus !== "function" ||
      !Number.isSafeInteger(maxPendingEvents) || maxPendingEvents < 1 ||
      maxPendingEvents > MAX_PENDING_EVENTS) {
    throw new TypeError("Central feed dependencies or queue bound are invalid.");
  }

  const allowed = new Map(selected.map((item) => [item.instrumentId, item.exchange]));
  let state = "idle";
  let stream = null;
  let pending = 0;
  let generation = 0;
  let lastEventAtMs = null;
  let lastErrorCode = null;
  const lastEventByInstrument = new Map();
  const eventQueues = new Map();
  let activePublishes = 0;
  const publishDrainWaiters = new Set();

  function waitForActivePublishes() {
    if (activePublishes === 0) return Promise.resolve();
    return new Promise((resolve) => publishDrainWaiters.add(resolve));
  }

  function finishPublish() {
    activePublishes = Math.max(0, activePublishes - 1);
    if (activePublishes === 0) {
      for (const resolve of publishDrainWaiters) resolve();
      publishDrainWaiters.clear();
    }
  }

  function status(next, code = null) {
    state = next;
    lastErrorCode = code;
    onStatus(Object.freeze({
      state,
      providerId: provider.providerId,
      instrumentCount: selected.length,
      pendingEvents: pending,
      lastEventAtMs,
      errorCode: lastErrorCode,
    }));
  }

  function processEvent(input, runId) {
    if (state !== "running" || runId !== generation) return Promise.resolve(false);
    if (pending >= maxPendingEvents) {
      status("degraded", "central_feed_backpressure");
      return Promise.reject(Object.assign(
        new Error("Central feed queue is full; event was not published."),
        { code: "central_feed_backpressure", status: 503 },
      ));
    }

    pending += 1;
    const queueKey = typeof input?.instrumentId === "string"
      ? input.instrumentId
      : Symbol("invalid-market-feed-event");
    const previous = eventQueues.get(queueKey) || Promise.resolve();
    const task = previous.catch(() => false).then(async () => {
      if (state !== "running" || runId !== generation) return false;
      if (!privateBrokerSessionMode) assertRightsApproved();
      if (!input || typeof input !== "object" || input.providerId !== provider.providerId) {
        fail("Central feed event provider attribution mismatch.", "invalid_market_data", 409);
      }
      const exchange = allowed.get(input.instrumentId);
      if (!exchange || input.exchange !== exchange) {
        fail("Central feed event instrument is not in the approved subscription set.", "invalid_market_data", 409);
      }

      const event = normalizeMarketDataSnapshot(input, {
        expectedProviderId: provider.providerId,
        expectedInstrumentId: input.instrumentId,
        nowMs: clock(),
      });
      const previousEvent = lastEventByInstrument.get(event.instrumentId);
      if (previousEvent && previousEvent.sourceSequence === event.sourceSequence) {
        fail("Duplicate market-data source sequence rejected.", "duplicate_market_data_event", 409);
      }
      if (previousEvent && event.lastTradeTimestampMs <= previousEvent.lastTradeTimestampMs) {
        fail("Out-of-order market-data event rejected.", "out_of_order_market_data_event", 409);
      }

      if ((input.userId !== undefined && input.userId !== feedPrincipal.userId) ||
          (input.tenantId !== undefined && input.tenantId !== feedPrincipal.tenantId)) {
        fail("Provider event principal does not match its isolated feed session.", "market_feed_principal_mismatch", 403);
      }
      const entitlement = privateBrokerSessionMode
        ? await resolveUserBrokerSessionEntitlement({ principal: feedPrincipal, userId: feedPrincipal.userId, tenantId: feedPrincipal.tenantId, providerId: provider.providerId, instrumentId: input.instrumentId, exchange })
        : await resolveProviderEntitlement({
        principal: feedPrincipal,
        userId: feedPrincipal.userId,
        tenantId: feedPrincipal.tenantId,
        providerId: provider.providerId,
        instrumentId: input.instrumentId,
        exchange,
      });
      if (privateBrokerSessionMode
        ? !(entitlement && entitlement.mode === "per_user_broker_session" && entitlement.approved === true && entitlement.paperTradingAllowed === true && entitlement.redistributionAllowed === false && typeof entitlement.reference === "string" && entitlement.reference.trim())
        : !validEntitlement(entitlement)) {
        fail("Central feed provider entitlement is missing or not approved.", "market_data_entitlement_denied", 403);
      }
      if (state !== "running" || runId !== generation) return false;

      // Recheck ordering after the asynchronous entitlement lookup. The per-
      // instrument queue prevents competing callbacks from publishing out of order.
      const latestEvent = lastEventByInstrument.get(event.instrumentId);
      if (latestEvent && latestEvent.sourceSequence === event.sourceSequence) {
        fail("Duplicate market-data source sequence rejected.", "duplicate_market_data_event", 409);
      }
      if (latestEvent && event.lastTradeTimestampMs <= latestEvent.lastTradeTimestampMs) {
        fail("Out-of-order market-data event rejected.", "out_of_order_market_data_event", 409);
      }

      const channel = "s-trade:market-data:" + encodeURIComponent(event.instrumentId);
      activePublishes += 1;
      try {
        await transport.publish(channel, Object.freeze({
          ...event,
          userId: feedPrincipal.userId,
          tenantId: feedPrincipal.tenantId,
          providerId: provider.providerId,
          entitlementReference: entitlement.reference,
          ...(privateBrokerSessionMode ? {} : {
            rightsApprovalReference: entitlement.rightsApprovalReference,
            regulatoryApprovalReference: entitlement.regulatoryApprovalReference,
          }),
        }));
      } catch (error) {
        if (state === "running" && runId === generation) {
          status("degraded", error && typeof error.code === "string"
            ? error.code
            : "central_feed_publish_failed");
        }
        throw error;
      } finally {
        finishPublish();
      }

      if (state !== "running" || runId !== generation) return false;
      lastEventByInstrument.set(event.instrumentId, {
        sourceSequence: event.sourceSequence,
        lastTradeTimestampMs: event.lastTradeTimestampMs,
      });
      lastEventAtMs = clock();
      return true;
    }).catch((error) => {
      if (state === "running" && runId === generation) {
        if (error && error.code === "market_data_rights_not_approved") status("blocked", error.code);
        else if (error && error.code === "market_data_entitlement_denied") status("blocked", error.code);
      }
      throw error;
    }).finally(() => {
      if (eventQueues.get(queueKey) === task) eventQueues.delete(queueKey);
      pending = Math.max(0, pending - 1);
    });
    eventQueues.set(queueKey, task);
    return task;
  }

  async function start() {
    if (state !== "idle") fail("Central feed can only be started once per instance.", "central_feed_invalid_state", 409);
    const runId = ++generation;
    status("starting");
    try {
      if (!privateBrokerSessionMode) assertRightsApproved();
      const health = await provider.getHealth();
      if (runId !== generation || state === "stopped") return false;
      if (!health || health.healthy !== true) fail("Central feed provider health check failed.", "provider_unavailable");
      const authorizedInstruments = [];
      for (const item of selected) {
        if (!privateBrokerSessionMode) assertRightsApproved();
        const entitlement = privateBrokerSessionMode
          ? await resolveUserBrokerSessionEntitlement({ principal: feedPrincipal, userId: feedPrincipal.userId, tenantId: feedPrincipal.tenantId, providerId: provider.providerId, instrumentId: item.instrumentId, exchange: item.exchange })
          : await resolveProviderEntitlement({
          principal: feedPrincipal,
          userId: feedPrincipal.userId,
          tenantId: feedPrincipal.tenantId,
          providerId: provider.providerId,
          instrumentId: item.instrumentId,
          exchange: item.exchange,
        });
        if (runId !== generation || state === "stopped") return false;
        if (privateBrokerSessionMode
          ? !(entitlement && entitlement.mode === "per_user_broker_session" && entitlement.approved === true && entitlement.paperTradingAllowed === true && entitlement.redistributionAllowed === false && typeof entitlement.reference === "string" && entitlement.reference.trim())
          : !validEntitlement(entitlement)) {
          fail("Central feed provider entitlement is missing for " + item.instrumentId + ".", "market_data_entitlement_denied", 403);
        }
        authorizedInstruments.push(Object.freeze({
          ...item,
          entitlementReference: entitlement.reference,
        }));
      }
      if (runId !== generation || state === "stopped") return false;
      stream = await provider.openStream({
        principal: feedPrincipal,
        userId: feedPrincipal.userId,
        tenantId: feedPrincipal.tenantId,
        instruments: Object.freeze(authorizedInstruments),
        onEvent: (event) => processEvent(event, runId),
        onError: (error) => {
          if (state === "running" && runId === generation) {
            status("degraded", error && typeof error.code === "string" ? error.code : "provider_stream_error");
          }
        },
      });
      if (!stream || typeof stream.close !== "function") {
        fail("Central feed provider did not return a closable stream.", "invalid_provider_stream", 502);
      }
      if (runId !== generation) {
        await stream.close();
        stream = null;
        return false;
      }
      status("running");
      return true;
    } catch (error) {
      if (stream && typeof stream.close === "function") {
        try { await stream.close(); } catch (_) {}
      }
      stream = null;
      // stop() owns the terminal state. A late health/entitlement/transport
      // rejection from this generation must never resurrect the feed as blocked.
      if (runId !== generation || state === "stopped") return false;
      status("blocked", error && typeof error.code === "string" ? error.code : "central_feed_start_failed");
      throw error;
    }
  }

  async function stop() {
    if (state === "stopped") return false;
    generation += 1;
    const current = stream;
    stream = null;
    status("stopped");
    if (current) await current.close();
    // A publish accepted before stop may finish, but stop does not resolve until
    // that in-flight Redis publish has settled. Queued events recheck generation
    // before publishing and therefore cannot escape after shutdown completes.
    await waitForActivePublishes();
    return true;
  }

  function getStatus() {
    return Object.freeze({
      state,
      providerId: provider.providerId,
      instrumentCount: selected.length,
      pendingEvents: pending,
      lastEventAtMs,
      errorCode: lastErrorCode,
    });
  }

  return Object.freeze({ start, stop, getStatus });
}

module.exports = {
  MAX_INSTRUMENTS,
  MAX_PENDING_EVENTS,
  createCentralMarketFeed,
  validateInstrumentList,
  validateFeedPrincipal,
  validEntitlement,
  BROKER_CONNECTION_NAMES,
  createUserBrokerSessionEntitlementResolver,
};

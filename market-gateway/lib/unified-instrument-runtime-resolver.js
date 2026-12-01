"use strict";

const { buildProviderSymbolMap } = require("./instrument-identity");

const PROVIDER_ALIASES = Object.freeze({
  upstox: "upstox",
  fyers: "fyers",
  angelone: "angel_one",
  angel_one: "angel_one",
});

const NATIVE_KEY_BY_PROVIDER = Object.freeze({
  upstox: "instrumentKey",
  fyers: "symbol",
  angel_one: "symbolToken",
});

function fail(message, code = "instrument_mapping_unavailable", status = 404) {
  throw Object.assign(new Error(message), { code, status });
}

function normalizeProviderId(providerId) {
  const normalized = PROVIDER_ALIASES[providerId];
  if (!normalized) fail("Unsupported instrument-master provider.", "unsupported_market_feed_provider", 400);
  return normalized;
}

/**
 * Builds one immutable runtime lookup from the existing attested instrument
 * master registry. Registry entries must retain the provenance and per-row
 * sourceAttestation fields produced by instrument-master-ingestion.js.
 *
 * Expected registry shape: an array of validated master snapshots, each
 * scoped to one provider and exchange and carrying its attested source fields.
 * No symbol, token, ISIN or canonical identity is synthesized here.
 */
function createUnifiedInstrumentResolver({ registry, now = () => Date.now(), maxAgeMs = 7 * 86400000 } = {}) {
  if (!Array.isArray(registry) || registry.length === 0 ||
      typeof now !== "function" || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) {
    throw new TypeError("A populated attested instrument-master registry and valid clock are required.");
  }

  const nowMs = now();
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new TypeError("Unified instrument resolver clock is invalid.");
  }

  // buildProviderSymbolMap performs the existing canonical identity and
  // artifact-attestation consistency checks for every registry row.
  const attestedMappings = buildProviderSymbolMap(registry);
  const byCanonical = new Map();
  const byNative = new Map();

  for (const mapping of attestedMappings) {
    const providerId = normalizeProviderId(mapping.providerId);
    const nativeField = NATIVE_KEY_BY_PROVIDER[providerId];
    const sourceDateMs = Date.parse(mapping.sourceDate + "T00:00:00Z");
    const attestedAtMs = mapping.sourceAttestation?.attestedAtMs;

    if (!Number.isFinite(sourceDateMs) || sourceDateMs > nowMs ||
        nowMs - sourceDateMs > maxAgeMs ||
        !Number.isSafeInteger(attestedAtMs) || attestedAtMs > nowMs) {
      fail("Instrument-master attestation is stale or future-dated.", "instrument_master_stale", 409);
    }

    // Angel One equity IDs are canonical only when the attested row contains
    // a valid ISIN. buildProviderSymbolMap already validates this through the
    // canonical identity; retain an explicit guard at the runtime boundary.
    if (providerId === "angel_one" && mapping.instrumentId.startsWith("EQ:") &&
        !/^EQ:(NSE|BSE):[A-Z]{2}[A-Z0-9]{10}$/.test(mapping.instrumentId)) {
      fail("Angel One equity has no verified ISIN mapping.", "angel_one_isin_mapping_required", 409);
    }

    const nativeValue = providerId === "fyers"
      ? mapping.providerSymbol
      : mapping.providerInstrumentKey;
    if (typeof nativeValue !== "string" || !nativeValue.trim()) {
      fail("Attested provider-native instrument key is missing.", "instrument_master_unverified", 409);
    }

    const entry = Object.freeze({
      providerId: providerId === "angel_one" ? "angelone" : providerId,
      providerMasterId: mapping.providerId,
      exchange: mapping.exchange,
      segment: mapping.segment,
      instrumentId: mapping.instrumentId,
      [nativeField]: nativeValue,
      nativeInstrument: Object.freeze({
        [nativeField]: nativeValue,
        symbol: mapping.providerSymbol,
        providerInstrumentKey: mapping.providerInstrumentKey,
        exchangeSegment: mapping.segment,
        exchangeType: providerId === "angel_one"
          ? (mapping.segment === "NSE_EQ" || mapping.segment === "NSE_INDEX" ? 1
            : mapping.segment === "NSE_FO" ? 2
            : mapping.segment === "BSE_EQ" || mapping.segment === "BSE_INDEX" ? 3
            : mapping.segment === "BSE_FO" ? 4 : null)
          : null,
      }),
      sourceSha256: mapping.sourceSha256,
      sourceDate: mapping.sourceDate,
      sourceUrl: mapping.sourceUrl,
      sourceVersion: mapping.sourceVersion,
      ingestionId: mapping.ingestionId,
      authorityId: mapping.authorityId,
      publicationReference: mapping.publicationReference,
      sourceAttestation: mapping.sourceAttestation,
    });

    const canonicalKey = providerId + "|" + mapping.instrumentId;
    if (!byCanonical.has(canonicalKey)) byCanonical.set(canonicalKey, entry);
    else fail("More than one attested native mapping exists for this provider and canonical instrument.", "instrument_mapping_ambiguous", 409);

    const nativeKey = providerId + "|" + mapping.exchange + "|" + nativeValue;
    if (byNative.has(nativeKey)) {
      fail("Provider-native instrument key is duplicated in the attested registry.", "instrument_mapping_collision", 409);
    }
    byNative.set(nativeKey, entry);
  }

  function resolve({ providerId, instrumentId, exchange } = {}) {
    const provider = normalizeProviderId(providerId);
    if (typeof instrumentId !== "string" || !instrumentId.trim() ||
        !["NSE", "BSE"].includes(exchange)) {
      throw new TypeError("Provider, canonical instrument ID and NSE/BSE exchange are required.");
    }
    const result = byCanonical.get(provider + "|" + instrumentId);
    if (!result || result.exchange !== exchange) {
      fail("No attested native mapping exists for this provider and canonical instrument.");
    }
    return result;
  }

  function resolveNative({ providerId, exchange, nativeValue } = {}) {
    const provider = normalizeProviderId(providerId);
    if (typeof nativeValue !== "string" || !nativeValue.trim() ||
        !["NSE", "BSE"].includes(exchange)) {
      throw new TypeError("Provider, exchange and native instrument value are required.");
    }
    const result = byNative.get(provider + "|" + exchange + "|" + nativeValue);
    if (!result) fail("No attested canonical identity exists for this provider-native instrument.");
    return result;
  }

  function getStatus() {
    const counts = { upstox: 0, fyers: 0, angelone: 0 };
    for (const entry of byCanonical.values()) counts[entry.providerId] += 1;
    return Object.freeze({
      ready: byCanonical.size > 0,
      instrumentCount: byCanonical.size,
      providerCounts: Object.freeze(counts),
      registrySnapshotCount: registry.length,
    });
  }

  return Object.freeze({ resolve, resolveNative, getStatus });
}

module.exports = {
  PROVIDER_ALIASES,
  NATIVE_KEY_BY_PROVIDER,
  createUnifiedInstrumentResolver,
};

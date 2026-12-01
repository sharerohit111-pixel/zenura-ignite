"use strict";

const { createInstrumentMasterArtifactAttestor } = require("./instrument-master-artifact-attestation");
const { createOfficialOriginAndPayloadVerifier } = require("./official-origin-and-payload-verifier");
const { downloadAndIngestUpstoxInstrumentMaster, downloadAndIngestFyersInstrumentMasters } = require("./instrument-master-ingestion");
const { UPSTOX_INSTRUMENT_MASTER_URLS } = require("./instrument-master-provider-sources");
const { createUnifiedInstrumentResolver } = require("./unified-instrument-runtime-resolver");

function istDate(nowMs) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function nextDailyRefreshAt(nowMs) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Refresh clock is invalid.");
  const date = istDate(nowMs);
  const [year, month, day] = date.split("-").map(Number);
  const today0830Utc = Date.UTC(year, month - 1, day, 3, 0, 0, 0);
  return nowMs < today0830Utc ? today0830Utc : today0830Utc + 86400000;
}

function buildRegistrySnapshots(upstox, fyers, angelOne = null) {
  const snapshots = [];
  const addGroups = (snapshot) => {
    const groups = new Map();
    for (const instrument of snapshot.instruments || []) {
      const key = instrument.sourceUrl + "|" + instrument.exchange;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(instrument);
    }
    for (const instruments of groups.values()) {
      const first = instruments[0];
      snapshots.push(Object.freeze({
        providerId: first.providerId,
        exchange: first.exchange,
        sourceUrl: first.sourceUrl,
        sourceSha256: first.sourceSha256,
        sourceDate: first.sourceDate,
        sourceVersion: first.sourceVersion,
        ingestionId: first.ingestionId,
        authorityId: first.authorityId,
        publicationReference: first.publicationReference,
        instruments: Object.freeze(instruments),
      }));
    }
  };
  addGroups(upstox);
  addGroups(fyers);
  if (angelOne) addGroups(angelOne);
  if (!snapshots.some(x => x.providerId === "upstox") ||
      !snapshots.some(x => x.providerId === "fyers")) {
    throw Object.assign(new Error("Both Upstox and FYERS attested masters are required for an atomic runtime registry refresh."), {
      code: "instrument_master_registry_incomplete", status: 503,
    });
  }
  return Object.freeze(snapshots);
}

function createInstrumentMasterRuntimeRegistry({
  lookupAll,
  now = () => Date.now(),
  attestor,
  upstoxLoader = downloadAndIngestUpstoxInstrumentMaster,
  fyersLoader = downloadAndIngestFyersInstrumentMasters,
  angelOneLoader = null,
} = {}) {
  if (typeof now !== "function" || typeof upstoxLoader !== "function" ||
      typeof fyersLoader !== "function") throw new TypeError("Instrument registry dependencies are invalid.");
  const sourceAttestor = attestor || createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: createOfficialOriginAndPayloadVerifier(),
    now,
  });
  let registry = Object.freeze([]);
  let resolver = null;
  let updatedAtMs = null;
  let lastErrorCode = null;
  let angelOneLastErrorCode = null;
  let refreshing = null;

  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new TypeError("Registry refresh clock is invalid.");
      const sourceDate = istDate(timestamp);
      const sourceVersion = "official-master-" + sourceDate;
      const ingestionId = "runtime:" + sourceDate + ":" + timestamp;
      const [upstox, fyers] = await Promise.all([
        upstoxLoader({
          sourceUrl: UPSTOX_INSTRUMENT_MASTER_URLS[0], lookupAll, attestor: sourceAttestor,
          sourceVersion, sourceDate, ingestionId: ingestionId + ":upstox", now,
        }),
        fyersLoader({
          attestor: sourceAttestor, sourceVersion, sourceDate,
          ingestionId: ingestionId + ":fyers", lookupAll, now,
        }),
      ]);
      let angelOne = null;
      angelOneLastErrorCode = null;
      if (typeof angelOneLoader === "function") {
        try {
          angelOne = await angelOneLoader({
            attestor: sourceAttestor, sourceVersion, sourceDate,
            ingestionId: ingestionId + ":angel_one", lookupAll, now,
            referenceSnapshots: [upstox, fyers],
          });
        } catch (error) {
          // Angel One is optional: never block the required core providers.
          angelOneLastErrorCode = error?.code || "angel_one_optional_refresh_failed";
        }
      }
      const nextRegistry = buildRegistrySnapshots(upstox, fyers, angelOne);
      const nextResolver = createUnifiedInstrumentResolver({ registry: nextRegistry, now });
      // Swap the whole registry atomically; a failed provider refresh never
      // replaces the last-known-good snapshot with a partial provider master.
      registry = nextRegistry;
      resolver = nextResolver;
      updatedAtMs = now();
      lastErrorCode = null;
      return getStatus();
    })().catch(error => {
      lastErrorCode = error?.code || "instrument_master_refresh_failed";
      throw error;
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  function getResolver() {
    if (!resolver) throw Object.assign(new Error("Attested instrument runtime registry is not ready."), {
      code: "instrument_master_registry_unavailable", status: 503,
    });
    return resolver;
  }

  function getStatus() {
    return Object.freeze({
      ready: !!resolver,
      updatedAtMs,
      snapshotCount: registry.length,
      resolver: resolver ? resolver.getStatus() : null,
      lastErrorCode,
      angelOneLastErrorCode,
    });
  }

  return Object.freeze({ refresh, getResolver, getStatus });
}

module.exports = {
  istDate,
  nextDailyRefreshAt,
  buildRegistrySnapshots,
  createInstrumentMasterRuntimeRegistry,
};

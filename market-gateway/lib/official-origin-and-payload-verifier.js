"use strict";

const { createHash } = require("node:crypto");
const { parseInstrumentMaster } = require("./instrument-master-download");
const { parseUpstoxInstrumentMaster, parseFyersInstrumentMaster, parseAngelOneInstrumentMaster } = require("./instrument-master-provider-parsers");
const { PROVIDER_INSTRUMENT_MASTER_URLS } = require("./instrument-master-provider-sources");

const ALLOWED_HOSTS = new Set(["assets.upstox.com", "public.fyers.in", "margincalculator.angelone.in"]);
const DEFAULT_MINIMUM_RECORDS = 100;

function reject(message) {
  throw Object.assign(new Error(message), { code: "instrument_master_origin_payload_rejected", status: 409 });
}

function createOfficialOriginAndPayloadVerifier({ minimumRecords = DEFAULT_MINIMUM_RECORDS } = {}) {
  if (!Number.isSafeInteger(minimumRecords) || minimumRecords < 1 || minimumRecords > 100000) {
    throw new TypeError("Minimum instrument-master record count is invalid.");
  }

  return async function inspectSourceArtifact({
    providerId, artifactBytes, sourceUrl, sha256, httpStatus,
  } = {}) {
    if (!["upstox", "fyers", "angel_one"].includes(providerId) ||
        !(artifactBytes instanceof Uint8Array) || artifactBytes.byteLength === 0 ||
        httpStatus !== 200) {
      reject("Official instrument-master response must be HTTP 200 with a non-empty payload.");
    }

    let url;
    try { url = new URL(sourceUrl); } catch { reject("Instrument-master source URL is invalid."); }
    const approved = PROVIDER_INSTRUMENT_MASTER_URLS[providerId] || [];
    if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname) ||
        url.username || url.password || (url.port && url.port !== "443") ||
        url.hash || !approved.includes(url.href)) {
      reject("Instrument-master source is outside the strict official HTTPS origin allowlist.");
    }

    const bytes = Buffer.from(artifactBytes);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (typeof sha256 !== "string" || digest !== sha256) {
      reject("Instrument-master payload SHA-256 does not match the captured artifact.");
    }

    // All currently approved Upstox/FYERS source artifacts are JSON (Upstox
    // may be gzip-compressed JSON). CSV is intentionally not accepted because
    // none of these exact approved source URLs publishes a CSV master.
    let payload;
    try { payload = parseInstrumentMaster(bytes); }
    catch { reject("Official instrument-master payload is not valid JSON."); }

    let parsed;
    try {
      parsed = providerId === "upstox"
        ? parseUpstoxInstrumentMaster(payload)
        : providerId === "fyers"
          ? parseFyersInstrumentMaster(payload)
          : parseAngelOneInstrumentMaster(payload);
    } catch {
      reject("Instrument-master JSON schema or required provider fields are invalid.");
    }

    if (!Array.isArray(parsed) || parsed.length < minimumRecords) {
      reject("Instrument-master payload contains fewer than the minimum sane record count.");
    }

    // This proves source-location policy, byte integrity and payload shape only.
    // It deliberately does NOT authenticate the publisher. Never return the
    // `verified: true` contract consumed by createInstrumentMasterArtifactAttestor.
    return Object.freeze({
      verified: false,
      sourceValidated: true,
      publisherAuthenticated: false,
      sourceReference: url.href,
      artifactSha256: digest,
      verificationMethod: "official-origin-payload-integrity-only",
      recordCount: parsed.length,
      reason: "No independently trusted publisher signature or signed digest was verified.",
    });
  };
}

module.exports = {
  ALLOWED_HOSTS,
  DEFAULT_MINIMUM_RECORDS,
  createOfficialOriginAndPayloadVerifier,
};

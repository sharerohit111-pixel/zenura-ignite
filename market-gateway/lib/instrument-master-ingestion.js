"use strict";

const { attestDownloadedInstrumentMasterArtifact, parseInstrumentMaster } = require("./instrument-master-download");
const { downloadApprovedInstrumentMasterArtifact } = require("./instrument-master-download");
const { UPSTOX_INSTRUMENT_MASTER_URLS } = require("./instrument-master-provider-sources");

function fail(message) {
  throw Object.assign(new Error(message), { code: "instrument_master_unverified", status: 409 });
}

/**
 * Attests the captured source bytes before converting any provider rows into
 * canonical/native mappings. The injected verifier remains the authenticity
 * boundary; this function never treats a local digest as publisher proof.
 */
async function ingestCapturedInstrumentMasterArtifact({
  artifact, attestor, providerId, sourceVersion, sourceDate, ingestionId,
  normalizeInstrument, now = () => Date.now(),
} = {}) {
  if (typeof normalizeInstrument !== "function" || typeof now !== "function") {
    throw new TypeError("Instrument normalizer and ingestion clock are required.");
  }

  const verified = await attestDownloadedInstrumentMasterArtifact({
    artifact, attestor, providerId, sourceVersion, sourceDate, ingestionId,
  });

  // Re-parse only after verification so mutable cached payload objects cannot
  // diverge from the exact captured bytes whose digest and attestation passed.
  const capturedPayload = parseInstrumentMaster(verified.artifact.artifactBytes);
  const rows = Array.isArray(capturedPayload) ? capturedPayload : capturedPayload?.data;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 200000) {
    fail("Attested instrument-master payload is empty or exceeds the row limit.");
  }

  const instruments = rows.map((row) => {
    const mapped = normalizeInstrument(row);
    if (!mapped || typeof mapped.instrumentId !== "string" || !mapped.instrumentId.trim() ||
        !["NSE", "BSE"].includes(mapped.exchange) ||
        typeof mapped.providerInstrumentKey !== "string" || !mapped.providerInstrumentKey.trim() ||
        typeof mapped.providerSymbol !== "string" || !mapped.providerSymbol.trim()) {
      fail("Attested provider instrument row has an invalid canonical identity or incomplete native mapping.");
    }
    return Object.freeze({
      ...mapped,
      providerId,
      sourceSha256: verified.attestation.sourceSha256,
      sourceDate: verified.attestation.sourceDate,
      sourceUrl: verified.attestation.sourceUrl,
      sourceVersion: verified.attestation.sourceVersion,
      ingestionId: verified.attestation.ingestionId,
      authorityId: verified.attestation.authorityId,
      publicationReference: verified.attestation.publicationReference,
      sourceAttestation: Object.freeze({
        authorityId: verified.attestation.authorityId,
        publicationReference: verified.attestation.publicationReference,
        sourceSha256: verified.attestation.sourceSha256,
        sourceDate: verified.attestation.sourceDate,
        sourceUrl: verified.attestation.sourceUrl,
        sourceVersion: verified.attestation.sourceVersion,
        ingestionId: verified.attestation.ingestionId,
        attestedAtMs: verified.attestation.attestedAtMs,
      }),
    });
  });

  const seen = new Set();
  for (const item of instruments) {
    if (seen.has(item.instrumentId)) fail("Attested instrument master contains duplicate canonical identities.");
    seen.add(item.instrumentId);
  }

  const ingestedAtMs = now();
  if (!Number.isSafeInteger(ingestedAtMs) || ingestedAtMs <= 0) {
    fail("Instrument-master ingestion clock is invalid.");
  }

  return Object.freeze({
    providerId,
    sourceSha256: verified.attestation.sourceSha256,
    sourceDate: verified.attestation.sourceDate,
    sourceVersion: verified.attestation.sourceVersion,
    ingestionId: verified.attestation.ingestionId,
    authorityId: verified.attestation.authorityId,
    publicationReference: verified.attestation.publicationReference,
    sourceUrl: verified.attestation.sourceUrl,
    capturedAtMs: verified.artifact.capturedAtMs,
    ingestedAtMs,
    instruments: Object.freeze(instruments),
  });
}


/**
 * End-to-end Upstox gzip-JSON path: exact URL allowlisting and DNS-pinned
 * public HTTPS transport happen before artifact capture; the existing trusted
 * attestor still gates all normalization. This does not activate a provider.
 */
async function downloadAndIngestUpstoxInstrumentMaster({
  sourceUrl,lookupAll,attestor,sourceVersion,sourceDate,
  ingestionId,normalizeInstrument,now=()=>Date.now(),
  maxCompressedBytes,maxDecompressedBytes,timeoutMs
}={}) {
  const artifact=await downloadApprovedInstrumentMasterArtifact(sourceUrl,{
    approvedSources:UPSTOX_INSTRUMENT_MASTER_URLS,lookupAll,now,maxCompressedBytes,maxDecompressedBytes,timeoutMs
  });
  return ingestCapturedInstrumentMasterArtifact({
    artifact,attestor,providerId:"upstox",sourceVersion,sourceDate,
    ingestionId,normalizeInstrument,now
  });
}

module.exports = { ingestCapturedInstrumentMasterArtifact, downloadAndIngestUpstoxInstrumentMaster };

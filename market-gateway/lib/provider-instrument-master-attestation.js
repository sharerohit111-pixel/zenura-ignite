"use strict";

const { ingestCapturedInstrumentMasterArtifact } = require("./instrument-master-ingestion");

function fail(message) {
  throw Object.assign(new Error(message), { code: "instrument_master_unverified", status: 409 });
}

/**
 * Shared provider-adapter boundary. The client must return the raw-byte capture
 * envelope produced by downloadInstrumentMasterArtifact; parsed-only legacy
 * responses are deliberately rejected. Attestation is injected by the host.
 */
async function getAttestedInstrumentMaster({ providerId, client, attestor, args, now }) {
  if (typeof client?.downloadInstrumentMasterArtifact !== "function" ||
      typeof attestor?.attest !== "function") {
    fail(providerId + " instrument master requires captured bytes and a trusted attestor.");
  }
  const { sourceVersion, sourceDate, ingestionId } = args || {};
  if (typeof sourceVersion !== "string" || !sourceVersion.trim() ||
      typeof sourceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate) ||
      typeof ingestionId !== "string" || !ingestionId.trim()) {
    fail(providerId + " instrument master requires explicit source version, source date and ingestion ID.");
  }
  const artifact = await client.downloadInstrumentMasterArtifact(args);
  const ingested = await ingestCapturedInstrumentMasterArtifact({
    artifact, attestor, providerId, sourceVersion, sourceDate, ingestionId,
    normalizeInstrument: row => client.normalizeInstrument?.(row),
    now,
  });
  return Object.freeze({
    providerId,
    sourceSha256: ingested.sourceSha256,
    sourceDate: ingested.sourceDate,
    sourceVersion: ingested.sourceVersion,
    ingestionId: ingested.ingestionId,
    authorityId: ingested.authorityId,
    publicationReference: ingested.publicationReference,
    sourceUrl: ingested.sourceUrl,
    capturedAtMs: ingested.capturedAtMs,
    generatedAtMs: ingested.ingestedAtMs,
    sourceReference: ingested.publicationReference,
    instruments: ingested.instruments,
  });
}

module.exports = { getAttestedInstrumentMaster };

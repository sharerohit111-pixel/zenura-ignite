"use strict";

const { createHash } = require("node:crypto");
const FYERS_NSE_FO_URL = "https://public.fyers.in/sym_details/NSE_FO_sym_master.json";
const FYERS_NSE_FO_MAX_BYTES = 112 * 1024 * 1024;

function fail(message, code = "instrument_master_unverified") {
  throw Object.assign(new Error(message), { code, status: 409 });
}

function validDate(value) {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isHttpsUrl(value) {
  if (typeof value !== "string") return false;
  try { return new URL(value).protocol === "https:" && Boolean(new URL(value).hostname); }
  catch { return false; }
}

/**
 * Creates a fail-closed attestor for an original provider/exchange instrument
 * master artifact. The injected verifier is the trust boundary: it must verify
 * the artifact against an independently configured, trusted publication
 * channel. This module deliberately implements no provider-specific signature
 * or authenticity claim.
 */
function createInstrumentMasterArtifactAttestor({ verifySourceArtifact, now = () => Date.now() } = {}) {
  if (typeof verifySourceArtifact !== "function" || typeof now !== "function") {
    throw new TypeError("A trusted source-artifact verifier and clock are required.");
  }

  return Object.freeze({
    async attest({ providerId, artifactBytes, sourceUrl, sourceVersion, sourceDate, ingestionId, httpStatus } = {}) {
      const maxArtifactBytes = providerId === "fyers" && sourceUrl === FYERS_NSE_FO_URL ? FYERS_NSE_FO_MAX_BYTES : 50 * 1024 * 1024;
      if (typeof providerId !== "string" || !/^[a-z][a-z0-9_-]{1,39}$/.test(providerId) ||
          !(artifactBytes instanceof Uint8Array) || artifactBytes.byteLength === 0 ||
          artifactBytes.byteLength > maxArtifactBytes ||
          !isHttpsUrl(sourceUrl) ||
          typeof sourceVersion !== "string" || !sourceVersion.trim() || sourceVersion.length > 256 ||
          !validDate(sourceDate) ||
          typeof ingestionId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(ingestionId)) {
        fail("Original instrument-master artifact metadata is incomplete or invalid.");
      }

      const bytes = Buffer.from(artifactBytes);
      const digest = createHash("sha256").update(bytes).digest("hex");
      let verification;
      try {
        verification = await verifySourceArtifact({
          providerId,
          artifactBytes: bytes,
          sourceUrl,
          sourceVersion,
          sourceDate,
          sha256: digest,
          httpStatus,
        });
      } catch {
        fail("Trusted source-artifact verification failed.");
      }
      if (createHash("sha256").update(bytes).digest("hex") !== digest) {
        fail("Trusted source verifier modified the verified artifact bytes.");
      }
      if (!verification || verification.verified !== true ||
          typeof verification.authorityId !== "string" || !verification.authorityId.trim() ||
          typeof verification.publicationReference !== "string" || !verification.publicationReference.trim()) {
        fail("Source artifact was not verified by a configured trusted authority.");
      }

      const attestedAtMs = now();
      if (!Number.isSafeInteger(attestedAtMs) || attestedAtMs <= 0) {
        fail("Attestation clock is invalid.");
      }
      return Object.freeze({
        providerId,
        sourceUrl,
        sourceVersion,
        sourceDate,
        sourceSha256: digest,
        ingestionId,
        authorityId: verification.authorityId,
        publicationReference: verification.publicationReference,
        attestedAtMs,
      });
    },
  });
}

module.exports = { createInstrumentMasterArtifactAttestor };

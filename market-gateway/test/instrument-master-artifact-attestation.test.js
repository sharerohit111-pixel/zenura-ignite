"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createInstrumentMasterArtifactAttestor } = require("../lib/instrument-master-artifact-attestation");

const bytes = Buffer.from("deterministic synthetic instrument-master fixture");
const base = {
  providerId: "upstox",
  artifactBytes: bytes,
  sourceUrl: "https://example.invalid/instruments/master.csv",
  sourceVersion: "fixture-v1",
  sourceDate: "2026-11-29",
  ingestionId: "ingest-test-0001",
};

test("attests only after injected trusted verifier approves original bytes and metadata", async () => {
  let seen;
  const attestor = createInstrumentMasterArtifactAttestor({
    now: () => 1795924800000,
    verifySourceArtifact: async input => {
      seen = input;
      return { verified: true, authorityId: "test-trust-anchor", publicationReference: "fixture-publication-1" };
    },
  });
  const result = await attestor.attest(base);
  const expected = createHash("sha256").update(bytes).digest("hex");
  assert.equal(seen.sha256, expected);
  assert.equal(result.sourceSha256, expected);
  assert.equal(result.authorityId, "test-trust-anchor");
  assert.equal(result.ingestionId, base.ingestionId);
  assert.equal(Object.isFrozen(result), true);
});

test("fails closed when no trusted verifier approval is returned", async () => {
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: async () => ({ verified: false }),
  });
  await assert.rejects(attestor.attest(base), { code: "instrument_master_unverified" });
});

test("fails closed when trusted verifier throws", async () => {
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: async () => { throw new Error("offline"); },
  });
  await assert.rejects(attestor.attest(base), { code: "instrument_master_unverified" });
});

test("computes the digest from original bytes and ignores caller-supplied digest metadata", async () => {
  let verifiedInput;
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: async input => {
      verifiedInput = input;
      return { verified: true, authorityId: "a", publicationReference: "p" };
    },
  });
  const forgedDigest = "0".repeat(64);
  const result = await attestor.attest({ ...base, sourceSha256: forgedDigest, sha256: forgedDigest });
  const expected = createHash("sha256").update(bytes).digest("hex");
  assert.notEqual(expected, forgedDigest);
  assert.equal(verifiedInput.sha256, expected);
  assert.equal(result.sourceSha256, expected);
});

test("rejects invalid source URL, date and ingestion identity", async () => {
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: async () => ({ verified: true, authorityId: "a", publicationReference: "p" }),
  });
  await assert.rejects(attestor.attest({ ...base, sourceUrl: "file:///tmp/master.csv" }), { code: "instrument_master_unverified" });
  await assert.rejects(attestor.attest({ ...base, sourceUrl: "https://" }), { code: "instrument_master_unverified" });
  await assert.rejects(attestor.attest({ ...base, sourceUrl: "http://provider.example/master.csv" }), { code: "instrument_master_unverified" });
  await assert.rejects(attestor.attest({ ...base, sourceDate: "2026-02-31" }), { code: "instrument_master_unverified" });
  await assert.rejects(attestor.attest({ ...base, ingestionId: "x" }), { code: "instrument_master_unverified" });
  await assert.rejects(attestor.attest({ ...base, artifactBytes: Buffer.alloc(0) }), { code: "instrument_master_unverified" });
});


test("fails closed when the attestation clock is invalid", async () => {
  const attestor = createInstrumentMasterArtifactAttestor({
    now: () => Number.MAX_SAFE_INTEGER + 1,
    verifySourceArtifact: async () => ({ verified: true, authorityId: "a", publicationReference: "p" }),
  });
  await assert.rejects(attestor.attest(base), { code: "instrument_master_unverified" });
});

test("fails closed when verifier omits authority or publication evidence", async () => {
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: async () => ({ verified: true, authorityId: " ", publicationReference: "" }),
  });
  await assert.rejects(attestor.attest(base), { code: "instrument_master_unverified" });
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createOfficialOriginAndPayloadVerifier } = require("../lib/official-origin-and-payload-verifier");
const { createHash } = require("node:crypto");
const { createInstrumentMasterArtifactAttestor } = require("../lib/instrument-master-artifact-attestation");

function upstoxRows(count = 100) {
  return Array.from({ length: count }, (_, i) => ({
    instrument_key: "NSE_EQ|INE" + String(i).padStart(9, "0"),
    trading_symbol: "TEST" + i,
    exchange: "NSE",
    segment: "NSE_EQ",
    instrument_type: "EQ",
    lot_size: 1,
    tick_size: 0.05,
  }));
}
function fyersRows(count = 100) {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => {
    const symbol = "NSE:TEST" + i + "-EQ";
    return [symbol, {
      symTicker: symbol, fyToken: String(10000 + i), exchangeName: "NSE",
      segment: "10", exInstType: 0, minLotSize: 1, tickSize: 0.05,
    }];
  }));
}
function artifact(value) {
  const bytes = Buffer.from(JSON.stringify(value));
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

test("official-origin-and-payload verifier accepts valid Upstox JSON with exact official origin", async () => {
  const { bytes, sha256 } = artifact(upstoxRows());
  const verify = createOfficialOriginAndPayloadVerifier();
  const result = await verify({
    providerId: "upstox", artifactBytes: bytes, sourceUrl: "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
    sha256, httpStatus: 200,
  });
  assert.equal(result.verified, false);
  assert.equal(result.sourceValidated, true);
  assert.equal(result.publisherAuthenticated, false);
  assert.equal(result.verificationMethod, "official-origin-payload-integrity-only");
  assert.match(result.reason, /No independently trusted publisher signature/);
  assert.equal(result.recordCount, 100);
});

test("official-origin-and-payload verifier accepts valid FYERS keyed JSON", async () => {
  const { bytes, sha256 } = artifact(fyersRows());
  const result = await createOfficialOriginAndPayloadVerifier()({
    providerId: "fyers", artifactBytes: bytes,
    sourceUrl: "https://public.fyers.in/sym_details/NSE_CM_sym_master.json",
    sha256, httpStatus: 200,
  });
  assert.equal(result.recordCount, 100);
});


function angelOneRows(count = 100) {
  return Array.from({ length: count }, (_, i) => ({
    token: String(50000 + i), symbol: "TEST" + i + "-EQ",
    name: "TEST" + i, exch_seg: "nse_cm", instrumenttype: "",
    lotsize: "1", tick_size: "5", strike: "-1.000000", expiry: "",
  }));
}

test("official-origin-and-payload verifier accepts Angel One JSON only at its exact approved source", async () => {
  const { bytes, sha256 } = artifact(angelOneRows());
  const result = await createOfficialOriginAndPayloadVerifier()({
    providerId: "angel_one", artifactBytes: bytes,
    sourceUrl: "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json",
    sha256, httpStatus: 200,
  });
  assert.equal(result.verified, false);
  assert.equal(result.sourceValidated, true);
  assert.equal(result.publisherAuthenticated, false);
  assert.equal(result.recordCount, 100);
  await assert.rejects(() => createOfficialOriginAndPayloadVerifier()({
    providerId: "angel_one", artifactBytes: bytes,
    sourceUrl: "https://evil.example/OpenAPI_File/files/OpenAPIScripMaster.json",
    sha256, httpStatus: 200,
  }));
});

test("rejects non-200, empty, digest mismatch, wrong host, redirect target and undersized payload", async () => {
  const verify = createOfficialOriginAndPayloadVerifier();
  const { bytes, sha256 } = artifact(upstoxRows(99));
  const base = {
    providerId: "upstox", artifactBytes: bytes,
    sourceUrl: "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
    sha256, httpStatus: 200,
  };
  await assert.rejects(() => verify({ ...base, httpStatus: 204 }));
  await assert.rejects(() => verify({ ...base, artifactBytes: Buffer.alloc(0) }));
  await assert.rejects(() => verify({ ...base, sha256: "0".repeat(64) }));
  await assert.rejects(() => verify({ ...base, sourceUrl: "https://evil.example/instruments.json" }));
  await assert.rejects(() => verify({ ...base, sourceUrl: "https://public.fyers.in/redirected.json" }));
  await assert.rejects(() => verify(base));
});


test("origin and payload inspection cannot satisfy the trusted publisher attestor", async () => {
  const { bytes } = artifact(upstoxRows());
  const attestor = createInstrumentMasterArtifactAttestor({
    verifySourceArtifact: createOfficialOriginAndPayloadVerifier(),
  });
  await assert.rejects(() => attestor.attest({
    providerId: "upstox",
    artifactBytes: bytes,
    sourceUrl: "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
    sourceVersion: "official-master-2026-12-01",
    sourceDate: "2026-12-01",
    ingestionId: "ingest-20261201-upstox",
    httpStatus: 200,
  }), error => error.code === "instrument_master_unverified");
});

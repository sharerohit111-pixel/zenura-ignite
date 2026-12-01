"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeInstrumentRecord, canonicalIndexInstrumentId, buildInstrumentMaster, buildProviderSymbolMap } = require("../lib/instrument-identity");

const NOW = 1_795_478_400_000;
const META = {
  providerId: "upstox", exchange: "NSE", generatedAtMs: NOW - 1000,
  sourceDate: "2026-11-24", sourceReference: "official-provider-master",
  sourceSha256: "a".repeat(64), nowMs: NOW,
};
function equity(overrides = {}) {
  return {
    segment: "NSE_EQ", instrumentType: "EQUITY", providerInstrumentKey: "NSE_EQ|INE123456789",
    providerSymbol: "ABC-EQ", symbol: "ABC", isin: "INE123456789",
    tickSizePaise: 5, lotSize: 1, ...overrides,
  };
}
function attestMaster(master, { sourceUrl = "https://provider.example/master.gz", sourceVersion = "v2", ingestionId = "ingestion-test-0001", authorityId = "trusted-test-authority", publicationReference = "pub-2026-11-24" } = {}) {
  const metadata = { sourceUrl, sourceVersion, ingestionId, authorityId, publicationReference };
  return {
    ...master, ...metadata,
    instruments: master.instruments.map(item => Object.freeze({
      ...item,
      ...metadata,
      sourceSha256: master.sourceSha256,
      sourceDate: master.sourceDate,
      sourceAttestation: Object.freeze({ ...metadata, sourceSha256: master.sourceSha256, sourceDate: master.sourceDate, attestedAtMs: NOW - 500 }),
    })),
  };
}
function future(overrides = {}) {
  return {
    segment: "NSE_FO", instrumentType: "FUTURE", providerInstrumentKey: "NSE_FO|ABC-FUT",
    providerSymbol: "ABC FUT", symbol: "ABC", underlyingInstrumentId: "EQ:NSE:INE123456789",
    expiryDate: "2026-12-31", tickSizePaise: 5, lotSize: 500, ...overrides,
  };
}
test("canonical equity identity is exchange-scoped and ISIN-based", () => {
  const nse = normalizeInstrumentRecord(equity(), { providerId: "upstox", exchange: "NSE" });
  const bse = normalizeInstrumentRecord(equity({ segment: "BSE_EQ", providerInstrumentKey: "BSE_EQ|500001" }), { providerId: "kite", exchange: "BSE" });
  assert.equal(nse.instrumentId, "EQ:NSE:INE123456789");
  assert.equal(bse.instrumentId, "EQ:BSE:INE123456789");
});
test("derivative identities are contract-specific and independent of provider symbols", () => {
  const a = normalizeInstrumentRecord(future(), { providerId: "upstox", exchange: "NSE" });
  const b = normalizeInstrumentRecord(future({ providerInstrumentKey: "NFO|ABC26DEC", providerSymbol: "ABC26DECFUT" }), { providerId: "kite", exchange: "NSE" });
  assert.equal(a.instrumentId, b.instrumentId);
  const option = normalizeInstrumentRecord(future({
    instrumentType: "OPTION", providerInstrumentKey: "NSE_FO|ABC-CE",
    providerSymbol: "ABC CE", optionType: "CE", strikePricePaise: 125000,
  }), { providerId: "upstox", exchange: "NSE" });
  assert.match(option.instrumentId, /:CE:125000$/);
});
test("rejects invalid exchange segment, ISIN, option contract and lot/tick sizes", () => {
  assert.throws(() => normalizeInstrumentRecord(equity({ isin: "BAD" }), { providerId: "upstox", exchange: "NSE" }));
  assert.throws(() => normalizeInstrumentRecord(equity({ segment: "NSE_FO" }), { providerId: "upstox", exchange: "BSE" }));
  assert.throws(() => normalizeInstrumentRecord(future({ lotSize: 0 }), { providerId: "upstox", exchange: "NSE" }));
  assert.throws(() => normalizeInstrumentRecord(future({ instrumentType: "OPTION", optionType: "XX", strikePricePaise: 0 }), { providerId: "upstox", exchange: "NSE" }));
});
test("builds a provenance-bound master and rejects stale, future or duplicate identities", () => {
  const master = buildInstrumentMaster({ ...META, records: [equity()] });
  assert.equal(master.instrumentCount, 1);
  assert.equal(master.instruments[0].instrumentId, "EQ:NSE:INE123456789");
  assert.throws(() => buildInstrumentMaster({ ...META, generatedAtMs: NOW + 1, records: [equity()] }));
  assert.throws(() => buildInstrumentMaster({ ...META, sourceDate: "2026-11-25", records: [equity()] }));
  assert.throws(() => buildInstrumentMaster({ ...META, sourceDate: "2026-11-01", records: [equity()] }));
  assert.throws(() => buildInstrumentMaster({ ...META, records: [equity(), equity({ providerInstrumentKey: "another-key" })] }));
});
test("preserves captured-artifact attestation through native symbol mapping", () => {
  const base = buildInstrumentMaster({ ...META, records: [equity()] });
  const attested = attestMaster(base);
  const evidence = attested.instruments[0].sourceAttestation;
  const [mapping] = buildProviderSymbolMap([attested]);
  assert.equal(mapping.sourceUrl, evidence.sourceUrl);
  assert.equal(mapping.sourceVersion, evidence.sourceVersion);
  assert.equal(mapping.ingestionId, evidence.ingestionId);
  assert.equal(mapping.authorityId, evidence.authorityId);
  assert.equal(mapping.publicationReference, evidence.publicationReference);
  assert.equal(mapping.sourceAttestation, evidence);
});
test("rejects symbol mapping from a structurally valid but unattested master", () => {
  const raw = buildInstrumentMaster({ ...META, records: [equity()] });
  assert.throws(() => buildProviderSymbolMap([raw]), { code: "instrument_master_unverified" });
  const tampered = attestMaster(raw);
  const bad = {
    ...tampered,
    instruments: [Object.freeze({
      ...tampered.instruments[0],
      sourceAttestation: Object.freeze({ ...tampered.instruments[0].sourceAttestation, sourceUrl: "https://other.example/master.gz" }),
    })],
  };
  assert.throws(() => buildProviderSymbolMap([bad]), { code: "instrument_master_unverified" });
  for (const evidenceField of ["sourceSha256", "sourceDate"]) {
    const mismatchedEvidence = {
      ...tampered,
      instruments: [Object.freeze({
        ...tampered.instruments[0],
        sourceAttestation: Object.freeze({
          ...tampered.instruments[0].sourceAttestation,
          [evidenceField]: evidenceField === "sourceSha256" ? "f".repeat(64) : "2026-11-23",
        }),
      })],
    };
    assert.throws(() => buildProviderSymbolMap([mismatchedEvidence]), { code: "instrument_master_unverified" });
  }

  const wrongProvider = {
    ...tampered,
    instruments: [Object.freeze({ ...tampered.instruments[0], providerId: "angelone" })],
  };
  assert.throws(() => buildProviderSymbolMap([wrongProvider]), { code: "instrument_master_unverified" });
  const wrongExchange = {
    ...tampered,
    instruments: [Object.freeze({ ...tampered.instruments[0], exchange: "BSE" })],
  };
  assert.throws(() => buildProviderSymbolMap([wrongExchange]), { code: "instrument_master_unverified" });
  const missingNativeKey = {
    ...tampered,
    instruments: [Object.freeze({ ...tampered.instruments[0], providerInstrumentKey: "" })],
  };
  assert.throws(() => buildProviderSymbolMap([missingNativeKey]), { code: "instrument_master_unverified" });
  for (const field of ["sourceSha256", "sourceDate", "sourceUrl", "sourceVersion", "ingestionId", "authorityId", "publicationReference"]) {
    const mismatchedRow = {
      ...tampered,
      instruments: [Object.freeze({ ...tampered.instruments[0], [field]: "tampered-value" })],
    };
    assert.throws(() => buildProviderSymbolMap([mismatchedRow]), { code: "instrument_master_unverified" });
  }
  assert.throws(() => buildProviderSymbolMap([{ ...tampered, sourceDate: "2026-02-31" }]));
});
test("maps provider-specific symbols to the same canonical identity", () => {
  const upstox = attestMaster(buildInstrumentMaster({ ...META, records: [equity()] }));
  const kite = attestMaster(buildInstrumentMaster({
    ...META, providerId: "kite",
    records: [equity({ providerInstrumentKey: "NSE|12345", providerSymbol: "ABC" })],
  }), { sourceUrl: "https://kite.example/master.gz", ingestionId: "kite-ingestion-1", publicationReference: "kite-publication" });
  const mappings = buildProviderSymbolMap([upstox, kite]);
  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].instrumentId, mappings[1].instrumentId);
  assert.throws(() => buildProviderSymbolMap([upstox, upstox]), /Duplicate provider mapping key/);
});

test("provider symbol map rejects canonical identity tampering after artifact attestation", () => {
  const base = buildInstrumentMaster({ ...META, records: [equity()] });
  const attested = attestMaster(base);
  const tampered = {
   ...attested,
   instruments: [Object.freeze({ ...attested.instruments[0], instrumentId: "EQ:NSE:INE999999999" })],
  };
  assert.throws(() => buildProviderSymbolMap([tampered]), { code: "instrument_master_unverified" });
});

test("provider symbol keys are exchange-scoped but collide within one provider and exchange", () => {
  const nse = attestMaster(buildInstrumentMaster({
   ...META, records: [equity({ providerInstrumentKey: "SHARED-NATIVE-KEY" })],
  }));
  const bse = attestMaster(buildInstrumentMaster({
   ...META, exchange: "BSE",
   records: [equity({ segment: "BSE_EQ", providerInstrumentKey: "SHARED-NATIVE-KEY" })],
  }), { sourceUrl: "https://provider.example/bse-master.gz", ingestionId: "bse-ingestion-1", publicationReference: "bse-publication" });
  const exchangeScoped = buildProviderSymbolMap([nse, bse]);
  assert.equal(exchangeScoped.length, 2);
  assert.deepEqual(exchangeScoped.map(x => x.exchange).sort(), ["BSE", "NSE"]);

  const conflicting = attestMaster(buildInstrumentMaster({
   ...META, sourceSha256: "b".repeat(64),
   records: [equity({ providerInstrumentKey: "SHARED-NATIVE-KEY", isin: "INE987654321", symbol: "XYZ", providerSymbol: "XYZ-EQ" })],
  }), { sourceUrl: "https://provider.example/second-master.gz", ingestionId: "second-ingestion-1", publicationReference: "second-publication" });
  assert.throws(() => buildProviderSymbolMap([nse, conflicting]), /collision/i);
});

test("canonical index identity is exchange-scoped and independent of equity ISINs", () => {
  assert.equal(canonicalIndexInstrumentId({ exchange: "NSE", indexCode: "NIFTY50" }), "IDX:NSE:NIFTY50");
  assert.equal(canonicalIndexInstrumentId({ exchange: "NSE", indexCode: "BANKNIFTY" }), "IDX:NSE:BANKNIFTY");
  assert.equal(canonicalIndexInstrumentId({ exchange: "BSE", indexCode: "SENSEX" }), "IDX:BSE:SENSEX");
  assert.notEqual(
    canonicalIndexInstrumentId({ exchange: "NSE", indexCode: "SENSEX" }),
    canonicalIndexInstrumentId({ exchange: "BSE", indexCode: "SENSEX" })
  );
  assert.throws(() => canonicalIndexInstrumentId({ exchange: "MCX", indexCode: "NIFTY50" }));
  assert.throws(() => canonicalIndexInstrumentId({ exchange: "NSE", indexCode: "NIFTY 50" }));
  assert.throws(() => canonicalIndexInstrumentId({ exchange: "NSE", indexCode: "" }));
});


test("rejects derivatives whose canonical underlying belongs to another exchange",()=>{
  assert.throws(()=>normalizeInstrumentRecord(future({
    segment:"BSE_FO",
    underlyingInstrumentId:"EQ:NSE:INE123456789"
  }),{providerId:"upstox",exchange:"BSE"}),/same exchange/);
  assert.throws(()=>normalizeInstrumentRecord(future({
    segment:"NSE_FO",
    underlyingInstrumentId:"IDX:BSE:SENSEX"
  }),{providerId:"upstox",exchange:"NSE"}),/same exchange/);
});

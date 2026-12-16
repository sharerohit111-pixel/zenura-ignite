"use strict";

const { attestDownloadedInstrumentMasterArtifact } = require("./instrument-master-download");
const {
  downloadApprovedUpstoxInstrumentMasterArtifact,
  downloadApprovedAngelOneInstrumentMasterArtifact,
  downloadApprovedFyersInstrumentMasterArtifact,
} = require("./instrument-master-download");
const { parseUpstoxInstrumentMaster, parseAngelOneInstrumentMaster } = require("./instrument-master-provider-parsers");
const {
  normalizeUpstoxInstrumentMaster,
  normalizeFyersInstrument,
  buildProviderUnderlyingIndex,
  buildProviderIndexIndex,
  buildAngelOneReferenceIndexes,
  normalizeAngelOneInstrument,
} = require("./instrument-master-provider-normalizers");
const { visitFyersInstrumentMaster } = require("./instrument-master-provider-parsers");
const { canonicalIndexCode } = require("./canonical-index-code");
const { FYERS_INSTRUMENT_MASTER_URLS, ANGEL_ONE_INSTRUMENT_MASTER_URLS } = require("./instrument-master-provider-sources");

const FYERS_SUPPORTED_MASTER_SOURCES = Object.freeze({
  nseEquity: "https://public.fyers.in/sym_details/NSE_CM_sym_master.json",
  bseEquity: "https://public.fyers.in/sym_details/BSE_CM_sym_master.json",
  nseDerivatives: "https://public.fyers.in/sym_details/NSE_FO_sym_master.json",
  bseDerivatives: "https://public.fyers.in/sym_details/BSE_FO_sym_master.json",
});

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
  normalizeInstrument, normalizeInstruments, now = () => Date.now(),
} = {}) {
  if ((typeof normalizeInstrument !== "function" && typeof normalizeInstruments !== "function") || typeof now !== "function") {
    throw new TypeError("Instrument normalizer and ingestion clock are required.");
  }

  const verified = await attestDownloadedInstrumentMasterArtifact({
    artifact, attestor, providerId, sourceVersion, sourceDate, ingestionId,
  });

  // The private wrapper already parsed the exact verified snapshot after attestation.
  // Consume that new local payload once rather than retaining two large JSON graphs.
  const capturedPayload = verified.artifact.payload;
  const rows = Array.isArray(capturedPayload) ? capturedPayload : capturedPayload?.data;
  if ((!Array.isArray(rows) || rows.length === 0 || rows.length > 500000) &&
      typeof normalizeInstruments !== "function") {
    fail("Attested instrument-master payload is empty or exceeds the row limit.");
  }
  const normalized = typeof normalizeInstruments === "function"
    ? normalizeInstruments(capturedPayload)
    : rows.map(normalizeInstrument);
  if (!Array.isArray(normalized) || normalized.length === 0 || normalized.length > 200000) {
    fail("Provider normalizer returned an empty or oversized canonical instrument set.");
  }

  const instruments = normalized.map((mapped) => {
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
  const artifact=await downloadApprovedUpstoxInstrumentMasterArtifact(sourceUrl,{
    lookupAll,now,maxCompressedBytes,maxDecompressedBytes,timeoutMs
  });
  return ingestCapturedInstrumentMasterArtifact({
    artifact,attestor,providerId:"upstox",sourceVersion,sourceDate,
    ingestionId,normalizeInstruments:payload=>normalizeUpstoxInstrumentMaster(parseUpstoxInstrumentMaster(payload)),now
  });
}

/**
 * Attests and normalizes the four supported FYERS NSE/BSE cash and F&O
 * masters independently. Derivatives are joined only to canonical equities
 * produced from the separately attested cash masters. Unsupported index
 * underlyings and rows without a verified equity join are excluded rather
 * than being coerced into an equity identity.
 */
async function ingestCapturedFyersInstrumentMasterArtifacts({
  artifacts, loadArtifact, attestor, sourceVersion, sourceDate, ingestionId, now = () => Date.now(),
} = {}) {
  if ((!artifacts || typeof artifacts !== "object") && typeof loadArtifact !== "function" || typeof attestor?.attest !== "function") {
    throw new TypeError("Four captured FYERS artifacts and a trusted attestor are required.");
  }
  const checkSource = (key, artifact) => {
    if (!artifact || artifact.sourceUrl !== FYERS_SUPPORTED_MASTER_SOURCES[key]) {
      throw Object.assign(new Error("FYERS " + key + " artifact is missing or does not match its exact approved source."), {
        code: "instrument_master_source_mismatch", status: 422,
      });
    }
    return artifact;
  };
  if (artifacts) for (const key of Object.keys(FYERS_SUPPORTED_MASTER_SOURCES)) checkSource(key, artifacts[key]);
  const ingestOne = async (key, normalizeInstruments) => {
    const artifact = checkSource(key, artifacts ? artifacts[key] : await loadArtifact(key));
    return ingestCapturedInstrumentMasterArtifact({
      artifact, attestor, providerId: "fyers",
      sourceVersion: String(sourceVersion) + ":" + key,
      sourceDate, ingestionId: String(ingestionId) + ":" + key, normalizeInstruments, now,
    });
  };
  const normalizeSelected = (payload, predicate, options) => {
    const selected = [];
    visitFyersInstrumentMaster(payload, row => {
      // Inactive instruments are not eligible for the active canonical registry.
      if (row.tradeStatus !== 0 && predicate(row)) selected.push(normalizeFyersInstrument(row, options));
    });
    return selected;
  };
  const cashResults = [
    await ingestOne("nseEquity", payload => normalizeSelected(payload, row => (row.segment === "NSE_EQ" && row.isin && row.instrumentType === "0") || (row.segment === "NSE_INDEX" && row.instrumentType === "10" && !!canonicalIndexCode(row.exchange, row.providerSymbol || row.name)))),
    await ingestOne("bseEquity", payload => normalizeSelected(payload, row => (row.segment === "BSE_EQ" && row.isin && row.instrumentType === "0") || (row.segment === "BSE_INDEX" && row.instrumentType === "10" && !!canonicalIndexCode(row.exchange, row.providerSymbol || row.name)))),
  ];
  const cashInstruments = cashResults.flatMap(result => result.instruments);
  const canonicalEquities = cashInstruments.filter(item => item.instrumentType === "EQUITY");
  const canonicalIndices = cashInstruments.filter(item => item.instrumentType === "INDEX");
  if (canonicalEquities.length === 0 && canonicalIndices.length === 0) {
    fail("Attested FYERS cash masters contain no supported NSE/BSE equity or index references.");
  }
  const underlyingByProviderKey = buildProviderUnderlyingIndex(canonicalEquities);
  const indexByProviderKey = buildProviderIndexIndex(canonicalIndices);

  const derivativeResults = [
    await ingestOne("nseDerivatives", payload => normalizeSelected(payload, row => row.segment === "NSE_FO" && (["CE","PE","XX"].includes(row.optionType) && (["11","14"].includes(row.instrumentType) ? indexByProviderKey.has(row.underlyingProviderKey) : ["13","15"].includes(row.instrumentType) && underlyingByProviderKey.has(row.underlyingProviderKey))), { underlyingByProviderKey,indexByProviderKey })),
    await ingestOne("bseDerivatives", payload => normalizeSelected(payload, row => row.segment === "BSE_FO" && (["CE","PE","XX"].includes(row.optionType) && (["11","14"].includes(row.instrumentType) ? indexByProviderKey.has(row.underlyingProviderKey) : ["13","15"].includes(row.instrumentType) && underlyingByProviderKey.has(row.underlyingProviderKey))), { underlyingByProviderKey,indexByProviderKey })),
  ];

  const instruments = [
    ...cashResults.flatMap(result => result.instruments),
    ...derivativeResults.flatMap(result => result.instruments),
  ];
  const seen = new Set();
  for (const item of instruments) {
    if (seen.has(item.instrumentId)) fail("Attested FYERS masters contain duplicate canonical identities.");
    seen.add(item.instrumentId);
  }
  return Object.freeze({
    providerId: "fyers",
    instruments: Object.freeze(instruments),
    sourceArtifacts: Object.freeze(Object.fromEntries(
      [...cashResults, ...derivativeResults].map(result => [result.ingestionId, Object.freeze({
        sourceSha256: result.sourceSha256,
        sourceDate: result.sourceDate,
        sourceVersion: result.sourceVersion,
        ingestionId: result.ingestionId,
        sourceUrl: result.sourceUrl,
        authorityId: result.authorityId,
        publicationReference: result.publicationReference,
      })]),
    )),
    unsupportedOrUnmatchedDerivativeRowsExcluded: true,
  });
}

/**
 * Securely downloads the exact four supported FYERS cash/F&O source files.
 * Each captured file is independently attested before its parser is invoked.
 */
async function downloadAndIngestFyersInstrumentMasters({
  attestor, sourceVersion, sourceDate, ingestionId, lookupAll, now = () => Date.now(),
  maxCompressedBytes, maxDecompressedBytes, timeoutMs, dnsTimeoutMs,
} = {}) {
  const sources = FYERS_SUPPORTED_MASTER_SOURCES;
  for (const url of Object.values(sources)) {
    if (!FYERS_INSTRUMENT_MASTER_URLS.includes(url)) {
      throw new Error("FYERS source configuration is not present in the exact approved URL allowlist.");
    }
  }
  // Download, attest and normalize each source before fetching the next source.
  return ingestCapturedFyersInstrumentMasterArtifacts({
    loadArtifact: key => downloadApprovedFyersInstrumentMasterArtifact(sources[key], {
      lookupAll, now, maxCompressedBytes, maxDecompressedBytes, timeoutMs, dnsTimeoutMs,
    }),
    attestor, sourceVersion, sourceDate, ingestionId, now,
  });
}


/**
 * Angel One has no ISIN in its scrip master. Its rows are therefore joined
 * only against separately attested Upstox/FYERS cash equities. Ambiguous
 * aliases and derivatives without a unique equity underlying are excluded.
 */
async function ingestCapturedAngelOneInstrumentMasterArtifact({
 artifact,attestor,sourceVersion,sourceDate,ingestionId,referenceSnapshots,now=()=>Date.now(),
}={}){
 if(!Array.isArray(referenceSnapshots)||referenceSnapshots.length===0)
  fail("Angel One ingestion requires separately attested canonical reference snapshots.");
 const references=referenceSnapshots.flatMap(snapshot=>
  snapshot?.instruments?.filter(item=>item?.instrumentType==="EQUITY")||[]);
 const indexReferences=referenceSnapshots.flatMap(snapshot=>
  snapshot?.instruments?.filter(item=>item?.instrumentType==="INDEX")||[]);
 if(references.length===0&&indexReferences.length===0)fail("Angel One ingestion has no attested canonical equity or index references.");
 const indexes=buildAngelOneReferenceIndexes(references,indexReferences);
 return ingestCapturedInstrumentMasterArtifact({
  artifact,attestor,providerId:"angel_one",sourceVersion,sourceDate,ingestionId,now,
  normalizeInstruments:payload=>{
   const parsed=parseAngelOneInstrumentMaster(payload);
   const supported=parsed.filter(row=>["NSE_EQ","BSE_EQ","NSE_INDEX","BSE_INDEX","NSE_FO","BSE_FO"].includes(row.segment));
   const normalized=[];
   for(const row of supported){
    try{
     if(row.segment.endsWith("_EQ")||row.segment.endsWith("_INDEX"))normalized.push(normalizeAngelOneInstrument(row,indexes));
     else{
      normalized.push(normalizeAngelOneInstrument(row,indexes));
     }
    }catch(error){
     if(error?.code==="instrument_master_provider_normalization_rejected")continue;
     throw error;
    }
   }
   return normalized;
  },
 });
}

async function downloadAndIngestAngelOneInstrumentMaster({
 attestor,sourceVersion,sourceDate,ingestionId,referenceSnapshots,lookupAll,now=()=>Date.now(),
 maxCompressedBytes,maxDecompressedBytes,timeoutMs,dnsTimeoutMs,
}={}){
 const sourceUrl=ANGEL_ONE_INSTRUMENT_MASTER_URLS[0];
 const artifact=await downloadApprovedAngelOneInstrumentMasterArtifact(sourceUrl,{
  lookupAll,now,maxCompressedBytes,maxDecompressedBytes,timeoutMs,dnsTimeoutMs
 });
 return ingestCapturedAngelOneInstrumentMasterArtifact({
  artifact,attestor,sourceVersion,sourceDate,ingestionId,referenceSnapshots,now
 });
}

module.exports = {
  ingestCapturedInstrumentMasterArtifact,
  ingestCapturedAngelOneInstrumentMasterArtifact,
  downloadAndIngestAngelOneInstrumentMaster,
  downloadAndIngestUpstoxInstrumentMaster,
  ingestCapturedFyersInstrumentMasterArtifacts,
  downloadAndIngestFyersInstrumentMasters,
};

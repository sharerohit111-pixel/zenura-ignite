"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
const { downloadInstrumentMasterArtifact } = require("../lib/instrument-master-download");
const { createInstrumentMasterArtifactAttestor } = require("../lib/instrument-master-artifact-attestation");
const { ingestCapturedInstrumentMasterArtifact, downloadAndIngestUpstoxInstrumentMaster, ingestCapturedFyersInstrumentMasterArtifacts, ingestCapturedAngelOneInstrumentMasterArtifact } = require("../lib/instrument-master-ingestion");
const { parseUpstoxInstrumentMaster } = require("../lib/instrument-master-provider-parsers");
const { normalizeUpstoxInstrumentMaster } = require("../lib/instrument-master-provider-normalizers");

const NOW = Date.parse("2026-11-29T05:00:00Z");
const payload = [
  { token: "NSE_EQ|INE002A01018", symbol: "RELIANCE-EQ", instrumentId: "EQ:NSE:INE002A01018", exchange: "NSE" },
  { token: "BSE|500325", symbol: "RELIANCE", instrumentId: "EQ:BSE:INE002A01018", exchange: "BSE" },
];
const raw = gzipSync(Buffer.from(JSON.stringify(payload)));

async function capture() {
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(raw)); controller.close(); },
  });
  return downloadInstrumentMasterArtifact({
    ok: true, status: 200, url: "https://provider.example/instruments.csv.gz",
    headers: new Headers({ "content-type": "application/gzip", "content-encoding": "gzip" }),
    body,
  }, { now: () => NOW });
}
function attestor(verifier = async () => ({
  verified: true, authorityId: "trusted-test-authority", publicationReference: "pub-2026-11-29",
})) {
  return createInstrumentMasterArtifactAttestor({ verifySourceArtifact: verifier, now: () => NOW + 1 });
}
const metadata = {
  providerId: "upstox", sourceVersion: "2026-11-29", sourceDate: "2026-11-29",
  ingestionId: "ingest-2026-11-29-001", now: () => NOW + 2,
  normalizeInstrument: (row) => ({
    instrumentId: row.instrumentId, exchange: row.exchange,
    providerInstrumentKey: row.token, providerSymbol: row.symbol,
  }),
};

test("attests exact captured bytes before producing provenance-bound instrument mappings", async () => {
  const artifact = await capture();
  let verifiedBytes;
  const trusted = attestor(async (input) => {
    verifiedBytes = Buffer.from(input.artifactBytes);
    return { verified: true, authorityId: "trusted-test-authority", publicationReference: "pub-2026-11-29" };
  });
  const result = await ingestCapturedInstrumentMasterArtifact({ ...metadata, artifact, attestor: trusted });
  assert.deepEqual(verifiedBytes, raw);
  assert.equal(result.instruments.length, 2);
  assert.equal(result.instruments[0].providerId, "upstox");
  assert.equal(result.instruments[0].sourceSha256, artifact.sha256);
  assert.equal(result.instruments[0].sourceDate, "2026-11-29");
  assert.equal(result.instruments[0].sourceVersion, "2026-11-29");
  assert.equal(result.instruments[0].sourceUrl, "https://provider.example/instruments.csv.gz");
  assert.equal(result.instruments[0].authorityId, "trusted-test-authority");
  assert.equal(result.instruments[0].ingestionId, "ingest-2026-11-29-001");
  assert.equal(result.instruments[0].publicationReference, "pub-2026-11-29");
  assert.equal(result.instruments[0].sourceAttestation.authorityId, "trusted-test-authority");
  assert.equal(result.instruments[0].sourceAttestation.publicationReference, "pub-2026-11-29");
});

test("normalizes only rows reparsed from the verified captured bytes, not a mutated cached payload", async () => {
  const artifact = {
    ...await capture(),
    payload: [{ token: "TAMPERED", symbol: "TAMPERED", instrumentId: "EQ:BSE:TAMPERED", exchange: "BSE" }],
  };
  const result = await ingestCapturedInstrumentMasterArtifact({ ...metadata, artifact, attestor: attestor() });
  assert.equal(result.instruments.length, 2);
  assert.equal(result.instruments[0].instrumentId, "EQ:NSE:INE002A01018");
  assert.equal(result.instruments[0].exchange, "NSE");
  assert.equal(result.instruments[1].instrumentId, "EQ:BSE:INE002A01018");
  assert.equal(result.instruments[1].exchange, "BSE");
});

test("does not normalize rows when trusted verification is absent or rejects", async () => {
  const artifact = await capture();
  let normalized = 0;
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({
      ...metadata, artifact, attestor: undefined,
      normalizeInstrument: (row) => { normalized++; return metadata.normalizeInstrument(row); },
    }),
    /captured instrument-master artifact and trusted attestor are required/,
  );
  const rejecting = attestor(async () => ({ verified: false }));
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({
      ...metadata, artifact, attestor: rejecting,
      normalizeInstrument: (row) => { normalized++; return metadata.normalizeInstrument(row); },
    }),
    /not verified/,
  );
  assert.equal(normalized, 0);
});

test("rejects duplicate canonical identities and malformed mapped rows after attestation", async () => {
  const artifact = await capture();
  const duplicate = { ...metadata, normalizeInstrument: (row) => ({ ...metadata.normalizeInstrument(row), instrumentId: "EQ:NSE:DUP" }) };
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({ ...duplicate, artifact, attestor: attestor() }),
    /duplicate canonical identities/,
  );
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({
      ...metadata, artifact, attestor: attestor(),
      normalizeInstrument: () => ({ instrumentId: "bad", exchange: "MCX", providerInstrumentKey: "x", providerSymbol: "x" }),
    }),
    /invalid canonical identity or incomplete native mapping/,
  );
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({
      ...metadata, artifact, attestor: attestor(),
      normalizeInstrument: () => ({ instrumentId: "EQ:NSE:VALID", exchange: "NSE", providerSymbol: "RELIANCE" }),
    }),
    /incomplete native mapping/,
  );
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({
      ...metadata, artifact, attestor: attestor(),
      normalizeInstrument: () => ({ instrumentId: "EQ:NSE:VALID", exchange: "NSE", providerInstrumentKey: "NSE_EQ|1" }),
    }),
    /incomplete native mapping/,
  );
});

test("rejects a failed trusted verifier without manufacturing source provenance", async () => {
  const artifact = await capture();
  const rejecting = attestor(async () => { throw new Error("signature mismatch"); });
  await assert.rejects(
    ingestCapturedInstrumentMasterArtifact({ ...metadata, artifact, attestor: rejecting }),
    /Trusted source-artifact verification failed/,
  );
});


test("parses the exact byte snapshot that was verified even if the supplied artifact mutates during attestation", async () => {
  const captured = await capture();
  const replacement = gzipSync(Buffer.from(JSON.stringify([
    { token: "TAMPERED", symbol: "TAMPERED", instrumentId: "EQ:NSE:TAMPERED", exchange: "NSE" },
  ])));
  let reads = 0;
  const mutableArtifact = {
    sourceUrl: captured.sourceUrl,
    sha256: captured.sha256,
    byteLength: captured.byteLength,
    capturedAtMs: captured.capturedAtMs,
    get artifactBytes() {
      reads += 1;
      return Buffer.from(reads === 1 ? raw : replacement);
    },
  };
  let verifierBytes;
  const trusted = attestor(async input => {
    verifierBytes = Buffer.from(input.artifactBytes);
    return { verified: true, authorityId: "trusted-test-authority", publicationReference: "pub-2026-11-29" };
  });
  const result = await ingestCapturedInstrumentMasterArtifact({
    ...metadata, artifact: mutableArtifact, attestor: trusted,
  });
  assert.deepEqual(verifierBytes, raw);
  assert.equal(reads, 1);
  assert.equal(result.instruments.length, 2);
  assert.equal(result.instruments[0].instrumentId, "EQ:NSE:INE002A01018");
});


test("returns capture timestamp from the verified snapshot rather than mutable source metadata",async()=>{
 let changed=false;
 const counts={sourceUrl:0,sha256:0,byteLength:0,capturedAtMs:0,artifactBytes:0};
 const captured=await capture();
 const mutableArtifact={
  get sourceUrl(){counts.sourceUrl++;return changed?"https://attacker.example/replaced.gz":captured.sourceUrl;},
  get sha256(){counts.sha256++;return changed?"0".repeat(64):captured.sha256;},
  get byteLength(){counts.byteLength++;return changed?1:captured.byteLength;},
  get capturedAtMs(){counts.capturedAtMs++;return changed?1:captured.capturedAtMs;},
  get artifactBytes(){counts.artifactBytes++;return Buffer.from(raw);}
 };
 const trusted={attest:async value=>{
  changed=true;
  return {providerId:value.providerId,sourceUrl:value.sourceUrl,sourceSha256:require("node:crypto").createHash("sha256").update(value.artifactBytes).digest("hex"),sourceVersion:value.sourceVersion,sourceDate:value.sourceDate,ingestionId:value.ingestionId,authorityId:"trusted-test-authority",publicationReference:"pub-2026-11-29",attestedAtMs:NOW+1};
 }};
 const result=await ingestCapturedInstrumentMasterArtifact({...metadata,artifact:mutableArtifact,attestor:trusted});
 assert.equal(result.capturedAtMs,NOW);
 assert.equal(result.instruments.length,2);
 assert.deepEqual(counts,{sourceUrl:1,sha256:1,byteLength:1,capturedAtMs:1,artifactBytes:1});
});


test("FYERS cash masters are independently attested before canonical F&O underlying joins",async()=>{
 const sources={
  nseEquity:"https://public.fyers.in/sym_details/NSE_CM_sym_master.json",
  bseEquity:"https://public.fyers.in/sym_details/BSE_CM_sym_master.json",
  nseDerivatives:"https://public.fyers.in/sym_details/NSE_FO_sym_master.json",
  bseDerivatives:"https://public.fyers.in/sym_details/BSE_FO_sym_master.json"
 };
 const rows={
  nseEquity:{"NSE:RELIANCE-EQ":{fyToken:"NSE101",isin:"INE002A01018",symTicker:"NSE:RELIANCE-EQ",exchangeName:"NSE",segment:10,exInstType:0,minLotSize:1,tickSize:0.05,tradeStatus:1},"NSE:NIFTY50-INDEX":{fyToken:"NSEIDX1",symTicker:"NSE:NIFTY50-INDEX",exchangeName:"NSE",segment:10,exInstType:10,minLotSize:0,tickSize:0,tradeStatus:1}},
  bseEquity:{"BSE:RELIANCE":{fyToken:"BSE101",isin:"INE002A01018",symTicker:"BSE:RELIANCE",exchangeName:"BSE",segment:10,exInstType:0,minLotSize:1,tickSize:0.05,tradeStatus:1},"BSE:SENSEX-INDEX":{fyToken:"BSEIDX1",symTicker:"BSE:SENSEX-INDEX",exchangeName:"BSE",segment:10,exInstType:10,minLotSize:0,tickSize:0,tradeStatus:1}},
  nseDerivatives:{"NSE:RELIANCE26DEC26FUT":{fyToken:"NSEF1",symTicker:"NSE:RELIANCE26DEC26FUT",exchangeName:"NSE",segment:11,exInstType:13,minLotSize:250,tickSize:0.05,expiryDate:Math.floor(Date.parse("2026-12-31T00:00:00Z")/1000),strikePrice:0,optType:"XX",tradeStatus:1,underSym:"RELIANCE",underFyTok:"NSE101"},"NSE:NIFTY26DEC25000CE":{fyToken:"NSEIDXF1",symTicker:"NSE:NIFTY26DEC25000CE",exchangeName:"NSE",segment:11,exInstType:14,minLotSize:65,tickSize:0.05,expiryDate:Math.floor(Date.parse("2026-12-31T00:00:00Z")/1000),strikePrice:25000,optType:"CE",tradeStatus:1,underSym:"NIFTY50",underFyTok:"NSEIDX1"}},
  bseDerivatives:{"BSE:RELIANCE26DEC26CE":{fyToken:"BSEF1",symTicker:"BSE:RELIANCE26DEC26CE",exchangeName:"BSE",segment:11,exInstType:15,minLotSize:250,tickSize:0.05,expiryDate:Math.floor(Date.parse("2026-12-31T00:00:00Z")/1000),strikePrice:1500,optType:"CE",tradeStatus:1,underSym:"RELIANCE",underFyTok:"BSE101"},"BSE:SENSEX26DECFUT":{fyToken:"BSEIDXF1",symTicker:"BSE:SENSEX26DECFUT",exchangeName:"BSE",segment:11,exInstType:11,minLotSize:20,tickSize:0.05,expiryDate:Math.floor(Date.parse("2026-12-31T00:00:00Z")/1000),strikePrice:0,optType:"XX",tradeStatus:1,underSym:"SENSEX",underFyTok:"BSEIDX1"}}
 };
 const artifacts={};
 for(const [key,url] of Object.entries(sources)){
  const compressed=gzipSync(Buffer.from(JSON.stringify(rows[key])));
  const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(compressed));controller.close();}});
  artifacts[key]=await downloadInstrumentMasterArtifact({
   ok:true,status:200,url,headers:new Headers({"content-type":"application/gzip"}),body
  },{now:()=>NOW});
 }
 let attested=0;
 const trusted=attestor(async input=>{
  attested++;
  return {verified:true,authorityId:"fyers-test-authority",publicationReference:"fyers-pub-"+input.sourceVersion};
 });
 const result=await ingestCapturedFyersInstrumentMasterArtifacts({
  artifacts,attestor:trusted,sourceVersion:"2026-11-29",sourceDate:"2026-11-29",
  ingestionId:"fyers-ingest-001",now:()=>NOW+5
 });
 assert.equal(attested,4);
 assert.equal(result.instruments.length,8);
 assert.equal(result.instruments[0].instrumentId,"EQ:NSE:INE002A01018");
 assert.equal(result.instruments[1].instrumentId,"EQ:BSE:INE002A01018");
 assert.match(result.instruments[2].instrumentId,/^FUT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31$/);
 assert.equal(result.instruments[2].instrumentId,"IDX:NSE:NIFTY50");
 assert.equal(result.instruments[3].instrumentId,"EQ:BSE:INE002A01018");
 assert.equal(result.instruments[4].instrumentId,"IDX:BSE:SENSEX");
 assert.match(result.instruments[5].instrumentId,/^FUT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31$/);
 assert.match(result.instruments[6].instrumentId,/^OPT:NSE:NSE_FO:IDX:NSE:NIFTY50:2026-12-31:CE:2500000$/);
 assert.match(result.instruments[7].instrumentId,/^FUT:BSE:BSE_FO:IDX:BSE:SENSEX:2026-12-31$/);
 assert.equal(result.instruments[2].sourceAttestation.authorityId,"fyers-test-authority");
 assert.equal(result.instruments[2].sourceUrl,sources.nseDerivatives);
});

test("FYERS ingestion refuses a source artifact whose URL does not match its exact provider master",async()=>{
 const artifacts={nseEquity:{sourceUrl:"https://attacker.example/master.json"}};
 await assert.rejects(ingestCapturedFyersInstrumentMasterArtifacts({
  artifacts,attestor:attestor(),sourceVersion:"v1",sourceDate:"2026-11-29",ingestionId:"fyers-test"
 }),error=>error.code==="instrument_master_source_mismatch");
});

test("Upstox end-to-end path rejects an unapproved URL before attestation",async()=>{
 let attestCalls=0;
 const trusted={attest:async()=>{attestCalls++;throw new Error("must not be reached");}};
 await assert.rejects(downloadAndIngestUpstoxInstrumentMaster({
  sourceUrl:"https://assets.example.test/master.json.gz",
  lookupAll:async()=>[{address:"8.8.8.8",family:4}],
  attestor:trusted,sourceVersion:"v1",sourceDate:"2026-11-29",
  ingestionId:"ingest-test",normalizeInstrument:metadata.normalizeInstrument
 }),/not an explicitly approved exact source/);
 assert.equal(attestCalls,0);
});

test("Upstox end-to-end path rejects private DNS before attestation",async()=>{
 let attestCalls=0;
 const trusted={attest:async()=>{attestCalls++;throw new Error("must not be reached");}};
 const sourceUrl="https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz";
 await assert.rejects(downloadAndIngestUpstoxInstrumentMaster({
  sourceUrl,
  lookupAll:async()=>[{address:"127.0.0.1",family:4}],
  attestor:trusted,sourceVersion:"v1",sourceDate:"2026-11-29",
  ingestionId:"ingest-test",normalizeInstrument:metadata.normalizeInstrument
 }),error=>error.code==="instrument_master_ssrf_blocked");
 assert.equal(attestCalls,0);
});

test("Upstox ingestion parses and canonicalizes the exact attested BOD JSON before emitting mappings",async()=>{
 const isin="INE002A01018";
 const bodyRows=[
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|10001",lot_size:250,tick_size:5,trading_symbol:"RELIANCE FUT 31 DEC 26",expiry:Date.parse("2026-12-31T23:59:59Z"),underlying_key:"NSE_EQ|"+isin,underlying_symbol:"RELIANCE"},
  {segment:"NSE_EQ",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",isin,instrument_type:"EQ",instrument_key:"NSE_EQ|"+isin,lot_size:1,tick_size:5,trading_symbol:"RELIANCE"}
 ];
 const compressed=gzipSync(Buffer.from(JSON.stringify(bodyRows)));
 const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(compressed));controller.close();}});
 const artifact=await downloadInstrumentMasterArtifact({
  ok:true,status:200,url:"https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
  headers:new Headers({"content-type":"application/gzip"}),body
 },{now:()=>NOW});
 const result=await ingestCapturedInstrumentMasterArtifact({
  artifact,attestor:attestor(),providerId:"upstox",sourceVersion:"bod-2026-11-29",
  sourceDate:"2026-11-29",ingestionId:"upstox-bod-2026-11-29",
  normalizeInstruments:payload=>normalizeUpstoxInstrumentMaster(parseUpstoxInstrumentMaster(payload)),
  now:()=>NOW+2
 });
 assert.equal(result.instruments.length,2);
 assert.equal(result.instruments[0].instrumentId,"EQ:NSE:"+isin);
 assert.match(result.instruments[1].instrumentId,/^FUT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31$/);
 assert.equal(result.instruments[0].sourceSha256,artifact.sha256);
 assert.equal(result.instruments[1].sourceAttestation.authorityId,"trusted-test-authority");
});


test("Angel One ingestion attests its payload and joins only unique attested equity aliases",async()=>{
 const rows=[
  {token:"2885",symbol:"RELIANCE-EQ",name:"RELIANCE",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"nse_cm",tick_size:"5.000000"},
  {token:"99999",symbol:"RELIANCE31DEC26FUT",name:"RELIANCE",expiry:"31DEC2026",strike:"-1.000000",lotsize:"250",instrumenttype:"FUTSTK",exch_seg:"nfo",tick_size:"5.000000"},
  {token:"99998",symbol:"UNKNOWN31DEC26FUT",name:"UNKNOWN",expiry:"31DEC2026",strike:"-1.000000",lotsize:"250",instrumenttype:"FUTSTK",exch_seg:"nfo",tick_size:"5.000000"}
 ];
 const bytes=Buffer.from(JSON.stringify(rows));
 const artifact=await downloadInstrumentMasterArtifact({
  ok:true,status:200,url:"https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json",
  headers:new Headers({"content-type":"application/json"}),
  body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(bytes));controller.close();}})
 },{now:()=>NOW});
 let verified=0;
 const trusted=attestor(async input=>{
  verified++;
  assert.equal(input.providerId,"angel_one");
  assert.equal(input.sourceUrl,artifact.sourceUrl);
  return {verified:true,authorityId:"angel-test-authority",publicationReference:"angel-one-pub"};
 });
 const isin="INE002A01018";
 const result=await ingestCapturedAngelOneInstrumentMasterArtifact({
  artifact,attestor:trusted,sourceVersion:"v1",sourceDate:"2026-11-29",ingestionId:"angel-test-1",
  referenceSnapshots:[{instruments:[{
   providerId:"fyers",instrumentType:"EQUITY",exchange:"NSE",isin,
   instrumentId:"EQ:NSE:"+isin,symbol:"RELIANCE",providerSymbol:"NSE:RELIANCE-EQ"
  }]}],now:()=>NOW+10
 });
 assert.equal(verified,1);
 assert.equal(result.providerId,"angel_one");
 assert.equal(result.instruments.length,2);
 assert.equal(result.instruments[0].instrumentId,"EQ:NSE:"+isin);
 assert.match(result.instruments[1].instrumentId,/^FUT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31$/);
 assert.equal(result.instruments[0].sourceAttestation.authorityId,"angel-test-authority");
});

test("Angel One ingestion refuses to proceed without separately attested reference snapshots",async()=>{
 await assert.rejects(ingestCapturedAngelOneInstrumentMasterArtifact({
  artifact:{},attestor:attestor(),sourceVersion:"v1",sourceDate:"2026-11-29",ingestionId:"angel-no-reference"
 }),/separately attested canonical reference snapshots/);
});

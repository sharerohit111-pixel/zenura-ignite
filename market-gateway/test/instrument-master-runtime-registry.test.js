"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  istDate, nextDailyRefreshAt, buildRegistrySnapshots, createInstrumentMasterRuntimeRegistry,
} = require("../lib/instrument-master-runtime-registry");
const {createUnifiedInstrumentResolver}=require("../lib/unified-instrument-runtime-resolver");

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
const SHA = "a".repeat(64);

function snapshot(providerId, sourceUrl) {
  const sourceVersion = "official-master-2026-11-29";
  const sourceDate = "2026-11-29";
  const ingestionId = providerId + ":runtime:2026-11-29";
  const authorityId = "official-origin-and-payload-policy-v1";
  const publicationReference = sourceUrl + "#sha256=" + SHA;
  const sourceAttestation = Object.freeze({
    authorityId, publicationReference, sourceSha256: SHA, sourceDate,
    sourceUrl, sourceVersion, ingestionId, attestedAtMs: NOW,
  });
  const isin = "INE0ABC01016";
  const instrument = Object.freeze({
    providerId, exchange: "NSE", segment: "NSE_EQ", instrumentType: "EQUITY",
    providerInstrumentKey: providerId + "-key", providerSymbol: providerId + "-symbol",
    symbol: "TEST", tickSizePaise: 5, lotSize: 1, isin,
    instrumentId: "EQ:NSE:" + isin,
    sourceSha256: SHA, sourceDate, sourceUrl, sourceVersion, ingestionId,
    authorityId, publicationReference, sourceAttestation,
  });
  return Object.freeze({
    providerId, sourceSha256: SHA, sourceDate, sourceVersion, ingestionId,
    authorityId, publicationReference, sourceUrl, instruments: Object.freeze([instrument]),
  });
}

test("IST date and next 08:30 IST boundary are deterministic", () => {
  assert.equal(istDate(Date.UTC(2026, 10, 29, 3, 0)), "2026-11-29");
  assert.equal(nextDailyRefreshAt(Date.UTC(2026, 10, 29, 2, 59, 59)), Date.UTC(2026, 10, 29, 3, 0));
  assert.equal(nextDailyRefreshAt(Date.UTC(2026, 10, 29, 3, 0)), Date.UTC(2026, 10, 30, 3, 0));
});

test("registry groups mixed FYERS source artifacts and requires both providers", () => {
  const upstox = snapshot("upstox", "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
  const fyers = snapshot("fyers", "https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
  const registry = buildRegistrySnapshots(upstox, fyers);
  assert.equal(registry.length, 2);
  assert.deepEqual(registry.map(item => item.providerId).sort(), ["fyers", "upstox"]);
  assert.throws(() => buildRegistrySnapshots(upstox, { instruments: [] }), /both Upstox and FYERS/i);
});

test("runtime registry atomically installs unified resolver only after both loaders succeed", async () => {
  const upstox = snapshot("upstox", "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
  const fyers = snapshot("fyers", "https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
  const registry = createInstrumentMasterRuntimeRegistry({
    now: () => NOW,
    attestor: { attest: async () => ({}) },
    upstoxLoader: async () => upstox,
    fyersLoader: async () => fyers,
  });
  assert.throws(() => registry.getResolver(), error => error.code === "instrument_master_registry_unavailable");
  const status = await registry.refresh();
  assert.equal(status.ready, true);
  assert.equal(status.snapshotCount, 2);
  assert.equal(registry.getResolver().resolve({
    providerId: "upstox", instrumentId: "EQ:NSE:INE0ABC01016", exchange: "NSE",
  }).instrumentKey, "upstox-key");
  assert.equal(registry.getResolver().resolve({
    providerId: "fyers", instrumentId: "EQ:NSE:INE0ABC01016", exchange: "NSE",
  }).symbol, "fyers-symbol");
});


test("failed provider refresh preserves the last-known-good resolver atomically", async () => {
  const upstox = snapshot("upstox", "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
  const fyers = snapshot("fyers", "https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
  let failFyers = false;
  const registry = createInstrumentMasterRuntimeRegistry({
    now: () => NOW,
    attestor: { attest: async () => ({}) },
    upstoxLoader: async () => upstox,
    fyersLoader: async () => {
      if (failFyers) throw Object.assign(new Error("simulated FYERS source outage"), { code: "fyers_source_unavailable" });
      return fyers;
    },
  });

  await registry.refresh();
  const previousResolver = registry.getResolver();
  const previousStatus = registry.getStatus();
  failFyers = true;

  await assert.rejects(registry.refresh(), error => error.code === "fyers_source_unavailable");
  assert.equal(registry.getResolver(), previousResolver);
  assert.equal(registry.getStatus().ready, true);
  assert.equal(registry.getStatus().updatedAtMs, previousStatus.updatedAtMs);
  assert.equal(registry.getStatus().snapshotCount, previousStatus.snapshotCount);
  assert.equal(registry.getStatus().lastErrorCode, "fyers_source_unavailable");
  assert.equal(registry.getResolver().resolve({
    providerId: "upstox", instrumentId: "EQ:NSE:INE0ABC01016", exchange: "NSE",
  }).instrumentKey, "upstox-key");
});

test("concurrent refresh requests share one in-flight provider-master ingestion", async () => {
  const upstox = snapshot("upstox", "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
  const fyers = snapshot("fyers", "https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
  let upstoxCalls = 0;
  let fyersCalls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const registry = createInstrumentMasterRuntimeRegistry({
    now: () => NOW,
    attestor: { attest: async () => ({}) },
    upstoxLoader: async () => { upstoxCalls += 1; await gate; return upstox; },
    fyersLoader: async () => { fyersCalls += 1; await gate; return fyers; },
  });

  const first = registry.refresh();
  const second = registry.refresh();
  await Promise.resolve();
  assert.equal(upstoxCalls, 1);
  assert.equal(fyersCalls, 1);
  release();
  const [firstStatus, secondStatus] = await Promise.all([first, second]);
  assert.equal(firstStatus.ready, true);
  assert.equal(secondStatus.ready, true);
  assert.equal(registry.getStatus().snapshotCount, 2);
  assert.equal(upstoxCalls, 1);
  assert.equal(fyersCalls, 1);
});


test("optional Angel One snapshot joins the registry without changing core requirements",()=>{
 const upstox=snapshot("upstox","https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
 const fyers=snapshot("fyers","https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
 const angel=snapshot("angel_one","https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json");
 const registry=buildRegistrySnapshots(upstox,fyers,angel);
 assert.equal(registry.length,3);
 assert.deepEqual(registry.map(item=>item.providerId).sort(),["angel_one","fyers","upstox"]);
});

test("optional Angel One refresh failure does not block the atomic Upstox/FYERS core registry",async()=>{
 const upstox=snapshot("upstox","https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
 const fyers=snapshot("fyers","https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
 const registry=createInstrumentMasterRuntimeRegistry({
  now:()=>NOW,attestor:{attest:async()=>({})},
  upstoxLoader:async()=>upstox,fyersLoader:async()=>fyers,
  angelOneLoader:async()=>{throw Object.assign(new Error("optional source unavailable"),{code:"angel_one_source_unavailable"});}
 });
 const status=await registry.refresh();
 assert.equal(status.ready,true);
 assert.equal(status.snapshotCount,2);
 assert.equal(status.angelOneLastErrorCode,"angel_one_source_unavailable");
 assert.equal(registry.getResolver().resolve({
  providerId:"upstox",instrumentId:"EQ:NSE:INE0ABC01016",exchange:"NSE"
 }).instrumentKey,"upstox-key");
});


test("unified resolver exposes Angel One token mapping only for its canonical identity",()=>{
 const upstox=snapshot("upstox","https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz");
 const fyers=snapshot("fyers","https://public.fyers.in/sym_details/NSE_CM_sym_master.json");
 const angel=snapshot("angel_one","https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json");
 const registry=buildRegistrySnapshots(upstox,fyers,angel);
 const resolver=createUnifiedInstrumentResolver({registry,now:()=>NOW});
 const mapping=resolver.resolve({providerId:"angelone",instrumentId:"EQ:NSE:INE0ABC01016",exchange:"NSE"});
 assert.equal(mapping.symbolToken,"angel_one-key");
 assert.equal(mapping.nativeInstrument.exchangeSegment,"NSE_EQ");
 assert.equal(mapping.nativeInstrument.exchangeType,1);
 assert.equal(resolver.getStatus().providerCounts.angelone,1);
 assert.equal(resolver.resolveNative({providerId:"angel_one",exchange:"NSE",nativeValue:"angel_one-key"}).instrumentId,"EQ:NSE:INE0ABC01016");
});


test("runtime resolver crosswalks native index identifiers from all providers without token substitution",()=>{
 const sources={
  upstox:"https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
  fyers:"https://public.fyers.in/sym_details/NSE_CM_sym_master.json",
  angel_one:"https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
 };
 const native={
  upstox:{key:"NSE_INDEX|Nifty 50",symbol:"NIFTY 50"},
  fyers:{key:"NSE:NIFTY50-INDEX",symbol:"NSE:NIFTY50-INDEX"},
  angel_one:{key:"99926000",symbol:"NIFTY 50"}
 };
 const masters=Object.entries(sources).map(([providerId,sourceUrl])=>{
  const base=snapshot(providerId,sourceUrl);
  const prior=base.instruments[0];
  const instrument=Object.freeze({
   ...prior,segment:"NSE_INDEX",instrumentType:"INDEX",indexCode:"NIFTY50",
   providerInstrumentKey:native[providerId].key,providerSymbol:native[providerId].symbol,
   symbol:"NIFTY 50",instrumentId:"IDX:NSE:NIFTY50",isin:undefined,
   tickSizePaise:null,lotSize:null
  });
  return Object.freeze({...base,instruments:Object.freeze([instrument])});
 });
 const registry=buildRegistrySnapshots(masters[0],masters[1],masters[2]);
 const resolver=createUnifiedInstrumentResolver({registry,now:()=>NOW});
 for(const [providerId,expected] of Object.entries(native)){
  const mapping=resolver.resolve({providerId,instrumentId:"IDX:NSE:NIFTY50",exchange:"NSE"});
  assert.equal(mapping.instrumentId,"IDX:NSE:NIFTY50");
  assert.equal(resolver.resolveNative({providerId,exchange:"NSE",nativeValue:expected.key}).instrumentId,"IDX:NSE:NIFTY50");
  if(providerId==="fyers") assert.equal(mapping.symbol,expected.symbol);
 }
 assert.equal(resolver.getStatus().instrumentCount,3);
 assert.throws(()=>resolver.resolve({providerId:"angelone",instrumentId:"IDX:NSE:NIFTY50",exchange:"BSE"}),/No attested native mapping/);
});

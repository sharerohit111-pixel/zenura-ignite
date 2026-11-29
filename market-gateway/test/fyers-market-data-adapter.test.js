"use strict";
const test=require("node:test");const assert=require("node:assert/strict");const {createHash}=require("node:crypto");const {gzipSync}=require("node:zlib");
const {createFyersMarketDataAdapter}=require("../lib/fyers-market-data-adapter");
const {normalizeMarketDataSnapshot}=require("../lib/market-data-provider-contract");
const attestor={attest:async x=>({providerId:x.providerId,sourceUrl:x.sourceUrl,sourceSha256:createHash("sha256").update(x.artifactBytes).digest("hex"),sourceVersion:x.sourceVersion,sourceDate:x.sourceDate,ingestionId:x.ingestionId,authorityId:"test-authority",publicationReference:"test-publication",attestedAtMs:now})};
const now=Date.parse("2026-11-29T04:00:00Z"),args={userId:"u1",instrumentId:"EQ:NSE:INE002A01018",exchange:"NSE",entitlementReference:"rights",sourceVersion:"v1",sourceDate:"2026-11-24",ingestionId:"fyers-test-1"};
const native={providerId:"fyers",symbol:"NSE:RELIANCE-EQ",providerSymbol:"NSE:RELIANCE-EQ",providerInstrumentKey:"NSE:RELIANCE-EQ",instrumentId:args.instrumentId,exchange:"NSE",sourceDate:"2026-11-24",sourceSha256:"c".repeat(64),sourceUrl:"https://fyers.example/instruments.gz",sourceVersion:"v1",ingestionId:"fyers-test-1",authorityId:"test-authority",publicationReference:"test-publication",sourceAttestation:{authorityId:"test-authority",publicationReference:"test-publication",sourceUrl:"https://fyers.example/instruments.gz",sourceVersion:"v1",ingestionId:"fyers-test-1",sourceSha256:"c".repeat(64),sourceDate:"2026-11-24",attestedAtMs:now-400}};
function client(){return {getHealth:async()=>({healthy:true}),getQuote:async()=>({s:"ok",d:[{n:native.symbol,s:"ok",v:{lp:123.45,tt:Math.floor((now-1000)/1000)}}]}),getDepth:async()=>({tt:Math.floor((now-1000)/1000),bids:[{price:123.4,qty:10}],asks:[{price:123.5,qty:12}]}),getCandles:async()=>({s:"ok",candles:[[Math.floor((now-60000)/1000),123,125,122,124,100]]}),downloadInstrumentMasterArtifact:async()=>{const artifactBytes=gzipSync(Buffer.from(JSON.stringify([{instrumentId:args.instrumentId,exchange:"NSE",providerInstrumentKey:"NSE:RELIANCE-EQ",providerSymbol:"NSE:RELIANCE-EQ"}])));return {sourceUrl:"https://fyers.example/instruments.gz",capturedAtMs:now-500,byteLength:artifactBytes.length,sha256:createHash("sha256").update(artifactBytes).digest("hex"),artifactBytes,payload:[{instrumentId:args.instrumentId,exchange:"NSE"}]};},normalizeInstrument:x=>x,openStream:async()=>({close(){},subscribe(){}})};}
test("FYERS adapter normalizes quotes, depth, candles, instruments and stream contract",async()=>{const a=createFyersMarketDataAdapter({client:client(),resolveInstrument:async()=>native,attestor,now:()=>now});const q=await a.getQuote(args);assert.equal(q.lastPricePaise,12345);assert.equal(q.exchange,args.exchange);assert.equal(normalizeMarketDataSnapshot(q,{expectedProviderId:"fyers",expectedInstrumentId:args.instrumentId,nowMs:now,maxAgeMs:15000}).exchange,args.exchange);assert.equal((await a.getDepth(args)).bids[0].pricePaise,12340);assert.equal((await a.getCandles(args)).candles[0].closePaise,12400);const master=await a.getInstrumentMaster(args);assert.equal(master.instruments.length,1);assert.equal(master.sourceUrl,"https://fyers.example/instruments.gz");assert.equal(master.instruments[0].sourceUrl,master.sourceUrl);assert.equal(typeof (await a.openStream(args)).stream.close,"function");});
test("FYERS attested master ingestion preserves provenance through native resolver into quote",async()=>{
 const c=client();c.normalizeInstrument=()=>native;let resolved;
 const a=createFyersMarketDataAdapter({client:c,resolveInstrument:async()=>resolved,attestor,now:()=>now});
 const master=await a.getInstrumentMaster(args);resolved=master.instruments[0];
 assert.equal(resolved.sourceSha256,master.sourceSha256);assert.equal(resolved.sourceDate,master.sourceDate);assert.equal(resolved.sourceVersion,master.sourceVersion);assert.equal(resolved.ingestionId,master.ingestionId);assert.equal(resolved.publicationReference,master.publicationReference);assert.equal(resolved.sourceAttestation.authorityId,master.authorityId);
 const q=await a.getQuote(args);assert.equal(q.providerId,"fyers");
});
test("FYERS adapter rejects stale quotes and invalid provider envelopes",async()=>{const c=client();c.getQuote=async()=>({s:"ok",d:[{n:native.symbol,s:"ok",v:{lp:123.45,tt:Math.floor((now-20000)/1000)}}]});const a=createFyersMarketDataAdapter({client:c,resolveInstrument:async()=>native,now:()=>now});await assert.rejects(a.getQuote(args),{code:"stale_market_data"});});
test("FYERS adapter rejects invalid symbol mapping",async()=>{const a=createFyersMarketDataAdapter({client:client(),resolveInstrument:async()=>null,now:()=>now});await assert.rejects(a.getQuote(args),/symbol mapping is missing/);});
test("FYERS rejects native symbol mappings for a different canonical instrument",async()=>{const a=createFyersMarketDataAdapter({client:client(),resolveInstrument:async()=>({...native,instrumentId:"EQ:BSE:INE002A01018"}),now:()=>now});await assert.rejects(a.getQuote(args),{code:"instrument_mismatch"});});

test("FYERS stream receives the exact provenance-bound canonical and native identity",async()=>{
 const c=client();let received;
 c.openStream=async input=>{received=input;return {close(){},subscribe(){}};};
 const a=createFyersMarketDataAdapter({client:c,resolveInstrument:async()=>native,now:()=>now});
 const result=await a.openStream(args);
 assert.equal(received.nativeInstrument,native);
 assert.equal(received.nativeInstrument.instrumentId,args.instrumentId);
 assert.equal(received.nativeInstrument.exchange,args.exchange);
 assert.equal(received.nativeInstrument.symbol,native.providerSymbol);
 assert.equal(result.instrumentId,args.instrumentId);
 assert.equal(result.exchange,args.exchange);
});

test("FYERS adapter closes malformed but closable stream handles", async () => {
 const c = client();
 let closed = 0;
 c.openStream = async () => ({ close: async () => { closed += 1; } });
 const a = createFyersMarketDataAdapter({ client: c, resolveInstrument: async () => native, now: () => now });
 await assert.rejects(a.openStream(args), /stream handle is invalid/);
 assert.equal(closed, 1);
});


test("FYERS rejects stale and future-dated native instrument provenance for quotes and streams",async()=>{
 for(const sourceDate of ["2026-11-21","2026-11-30"]){
  const invalid={...native,sourceDate,sourceAttestation:{...native.sourceAttestation,sourceDate}};
  const a=createFyersMarketDataAdapter({client:client(),resolveInstrument:async()=>invalid,attestor,now:()=>now});
  await assert.rejects(a.getQuote(args),{code:"instrument_mismatch"});
  await assert.rejects(a.openStream(args),{code:"instrument_mismatch"});
 }
});

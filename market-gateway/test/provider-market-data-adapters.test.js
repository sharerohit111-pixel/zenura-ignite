"use strict";

const test=require("node:test");
const {createHash}=require("node:crypto");const {gzipSync}=require("node:zlib");
const assert=require("node:assert/strict");
const { createUpstoxMarketDataAdapter, createAngelOneMarketDataAdapter, istTimestamp }=require("../lib/provider-market-data-adapters");
const { normalizeMarketDataSnapshot }=require("../lib/market-data-provider-contract");
const attestor={attest:async x=>({providerId:x.providerId,sourceUrl:x.sourceUrl,sourceSha256:createHash("sha256").update(x.artifactBytes).digest("hex"),sourceVersion:x.sourceVersion,sourceDate:x.sourceDate,ingestionId:x.ingestionId,authorityId:"test-authority",publicationReference:"test-publication",attestedAtMs:NOW})};
const NOW=Date.parse("2026-11-24T04:30:00Z");
const args={userId:"user-1",instrumentId:"EQ:NSE:INE002A01018",exchange:"NSE",entitlementReference:"rights-ref",sourceVersion:"v1",sourceDate:"2026-11-24",ingestionId:"upstream-test-1"};
const upNative={providerId:"upstox",instrumentKey:"NSE_EQ|INE002A01018",providerInstrumentKey:"NSE_EQ|INE002A01018",providerSymbol:"RELIANCE-EQ",instrumentId:args.instrumentId,exchange:args.exchange,sourceDate:"2026-11-24",sourceSha256:"a".repeat(64),sourceUrl:"https://provider.example/instruments.gz",sourceVersion:"v1",ingestionId:"upstream-test-1",authorityId:"test-authority",publicationReference:"test-publication",sourceAttestation:{authorityId:"test-authority",publicationReference:"test-publication",sourceUrl:"https://provider.example/instruments.gz",sourceVersion:"v1",ingestionId:"upstream-test-1",sourceSha256:"a".repeat(64),sourceDate:"2026-11-24",attestedAtMs:NOW-400}};
const angelNative={providerId:"angelone",instrumentId:args.instrumentId,exchange:"NSE",exchangeSegment:"NSE",symbolToken:"3045",providerInstrumentKey:"3045",providerSymbol:"RELIANCE-EQ",sourceDate:"2026-11-24",sourceSha256:"b".repeat(64),sourceUrl:"https://provider.example/instruments.gz",sourceVersion:"v1",ingestionId:"upstream-test-1",authorityId:"test-authority",publicationReference:"test-publication",sourceAttestation:{authorityId:"test-authority",publicationReference:"test-publication",sourceUrl:"https://provider.example/instruments.gz",sourceVersion:"v1",ingestionId:"upstream-test-1",sourceSha256:"b".repeat(64),sourceDate:"2026-11-24",attestedAtMs:NOW-400}};
function upQuote(){return {status:"success",data:{"NSE_EQ:RELIANCE":{instrument_token:upNative.instrumentKey,last_price:123.45,timestamp:new Date(NOW-200).toISOString(),last_trade_time:String(NOW-300),depth:{buy:[{price:123.4,quantity:10}],sell:[{price:123.5,quantity:12}]}}}};}
function angelQuote(){return {status:true,data:{fetched:[{exchange:"NSE",symbolToken:"3045",ltp:123.45,exchFeedTime:"24-Nov-2026 10:00:00",exchTradeTime:"24-Nov-2026 09:59:59",depth:{buy:[{price:123.4,quantity:10}],sell:[{price:123.5,quantity:12}]}}]}};}
function clientFor(provider,quote){
 return {
  getHealth:async()=>({healthy:true}),
  getQuote:async()=>quote(),
  getCandles:async()=>provider==="upstox"?{status:"success",data:{candles:[[new Date(NOW-60000).toISOString(),123,125,122,124,100]]}}:{status:true,data:[[new Date(NOW-60000).toISOString(),123,125,122,124,100]]},
  getDepth:async()=>null,
  downloadInstrumentMasterArtifact:async()=>{const artifactBytes=gzipSync(Buffer.from(JSON.stringify([{instrumentId:args.instrumentId,exchange:"NSE",providerInstrumentKey:provider==="upstox"?upNative.instrumentKey:angelNative.symbolToken,providerSymbol:"RELIANCE-EQ"}])));return {sourceUrl:"https://provider.example/instruments.gz",capturedAtMs:NOW-500,byteLength:artifactBytes.length,sha256:createHash("sha256").update(artifactBytes).digest("hex"),artifactBytes,payload:[{instrumentId:args.instrumentId,exchange:"NSE"}]};},
  normalizeInstrument:row=>row,
  openStream:async()=>({close(){},subscribe(){}}),
 };
}
test("parses Angel One documented IST feed timestamps without local timezone dependence",()=>{
 assert.equal(istTimestamp("24-Nov-2026 10:00:00"),Date.UTC(2026,10,24,4,30,0));
 assert.equal(istTimestamp("bad"),null);
});
test("Upstox adapter normalizes V3 quote, candles, depth and stream handle",async()=>{
 const adapter=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>upNative,attestor,now:()=>NOW});
 const q=await adapter.getQuote(args);assert.equal(q.lastPricePaise,12345);assert.equal(q.providerId,"upstox");assert.equal(q.exchange,args.exchange);
 assert.equal(normalizeMarketDataSnapshot(q,{expectedProviderId:"upstox",expectedInstrumentId:args.instrumentId,nowMs:NOW,maxAgeMs:15000}).exchange,args.exchange);
 const master=await adapter.getInstrumentMaster(args);assert.equal(master.instruments.length,1);assert.equal(master.authorityId,"test-authority");assert.equal(master.sourceUrl,"https://provider.example/instruments.gz");assert.equal(master.instruments[0].sourceAttestation.sourceUrl,master.sourceUrl);assert.equal(master.instruments[0].sourceSha256,master.sourceSha256);
 const d=await adapter.getDepth(args);assert.equal(d.bids[0].pricePaise,12340);assert.equal(d.asks[0].quantity,12);
 const c=await adapter.getCandles(args);assert.equal(c.candles[0].closePaise,12400);
 assert.equal((await adapter.getHealth()).healthy,true);
 assert.equal(typeof (await adapter.openStream(args)).stream.close,"function");
});
test("Angel One adapter normalizes documented FULL quote, OHLC candles and depth",async()=>{
 const adapter=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>angelNative,attestor,now:()=>NOW});
 const q=await adapter.getQuote(args);assert.equal(q.lastPricePaise,12345);assert.equal(q.providerId,"angelone");assert.equal(q.exchange,args.exchange);
 assert.equal(normalizeMarketDataSnapshot(q,{expectedProviderId:"angelone",expectedInstrumentId:args.instrumentId,nowMs:NOW,maxAgeMs:15000}).exchange,args.exchange);
 const d=await adapter.getDepth(args);assert.equal(d.bids[0].pricePaise,12340);
 const c=await adapter.getCandles(args);assert.equal(c.candles[0].volume,100);
});
test("attested instrument-master ingestion feeds the native resolver before Upstox and Angel One quotes",async()=>{
 for (const provider of ["upstox","angelone"]) {
  const native=provider==="upstox"?upNative:angelNative;
  const client=clientFor(provider,provider==="upstox"?upQuote:angelQuote);
  client.normalizeInstrument=()=>native;
  let resolved;
  const adapter=provider==="upstox"
   ?createUpstoxMarketDataAdapter({client,resolveInstrument:async()=>resolved,attestor,now:()=>NOW})
   :createAngelOneMarketDataAdapter({client,resolveInstrument:async()=>resolved,attestor,now:()=>NOW});
  const master=await adapter.getInstrumentMaster(args);
  assert.equal(master.sourceUrl,"https://provider.example/instruments.gz");
  assert.equal(master.instruments[0].sourceAttestation.sourceUrl,master.sourceUrl);
  resolved=master.instruments[0];
  assert.equal(resolved.sourceSha256,master.sourceSha256);
  assert.equal(resolved.sourceDate,master.sourceDate);
  assert.equal(resolved.sourceVersion,master.sourceVersion);
  assert.equal(resolved.ingestionId,master.ingestionId);
  assert.equal(resolved.publicationReference,master.publicationReference);
  assert.equal(resolved.sourceAttestation.authorityId,master.authorityId);
  const quote=await adapter.getQuote(args);
  assert.equal(quote.providerId,provider);
 }
});

test("provider master adapters fail closed without raw capture and trusted attestor",async()=>{
 const c=clientFor("upstox",upQuote);let normalized=0;c.normalizeInstrument=row=>{normalized++;return row;};
 const noAttestor=createUpstoxMarketDataAdapter({client:c,resolveInstrument:async()=>upNative,now:()=>NOW});
 await assert.rejects(noAttestor.getInstrumentMaster(args),{code:"instrument_master_unverified"});assert.equal(normalized,0);
 const parsedOnly={...c,downloadInstrumentMasterArtifact:async()=>[{instrumentId:args.instrumentId,exchange:"NSE"}]};
 const noCapture=createAngelOneMarketDataAdapter({client:parsedOnly,resolveInstrument:async()=>angelNative,attestor,now:()=>NOW});
 await assert.rejects(noCapture.getInstrumentMaster(args));
});

test("rejects stale/future quotes and malformed provider envelopes",async()=>{
 const stale=createUpstoxMarketDataAdapter({client:clientFor("upstox",()=>({status:"success",data:{"key":{instrument_token:upNative.instrumentKey,last_price:123.45,timestamp:new Date(NOW-16000).toISOString(),last_trade_time:String(NOW-100)}}})),resolveInstrument:async()=>upNative,now:()=>NOW});
 await assert.rejects(stale.getQuote(args),{code:"stale_market_data"});
 const malformed=createAngelOneMarketDataAdapter({client:clientFor("angelone",()=>({status:false,data:{fetched:[]}})),resolveInstrument:async()=>angelNative,now:()=>NOW});
 await assert.rejects(malformed.getQuote(args),{code:"invalid_market_data"});
});
test("rejects crossed or malformed depth rather than manufacturing a book",async()=>{
 const client=clientFor("upstox",upQuote);
 client.getQuote=async()=>({status:"success",data:{"NSE_EQ:RELIANCE":{instrument_token:upNative.instrumentKey,last_price:123.45,timestamp:new Date(NOW-200).toISOString(),last_trade_time:String(NOW-300),depth:{buy:[{price:124,quantity:10}],sell:[{price:123,quantity:12}]}}}});
 const adapter=createUpstoxMarketDataAdapter({client,resolveInstrument:async()=>upNative,now:()=>NOW});
 await assert.rejects(adapter.getDepth(args),/strictly ordered|crossed/);
});

test("fails closed when a provider cannot resolve a native instrument for candles or streams",async()=>{
 const up=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>null,now:()=>NOW});
 await assert.rejects(up.getCandles(args),/instrument mapping is missing|does not match/);
 await assert.rejects(up.openStream(args),/instrument mapping is missing|does not match/);
 const angel=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>({...angelNative,instrumentId:"EQ:BSE:INE002A01018",exchange:"BSE"}),now:()=>NOW});
 await assert.rejects(angel.getCandles(args),/instrument mapping is missing|does not match/);
 await assert.rejects(angel.openStream(args),/instrument mapping is missing|does not match/);
});

test("rejects provider-native keys whose canonical identity or exchange differs from request",async()=>{
 const wrongUp=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>({...upNative,instrumentId:"EQ:BSE:INE002A01018"}),now:()=>NOW});
 await assert.rejects(wrongUp.getQuote(args),{code:"instrument_mismatch"});
 const wrongAngel=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>({...angelNative,exchange:"BSE"}),now:()=>NOW});
 await assert.rejects(wrongAngel.getQuote(args),{code:"instrument_mismatch"});
});

test("rejects provider-native mappings without validated master provenance",async()=>{
 const missingSha=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>({...upNative,sourceSha256:""}),now:()=>NOW});
 await assert.rejects(missingSha.getQuote(args),{code:"instrument_mismatch"});
 const missingEvidence=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>({...upNative,sourceAttestation:undefined}),now:()=>NOW});
 await assert.rejects(missingEvidence.getQuote(args),{code:"instrument_mismatch"});
 const mismatchedEvidence=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>({...angelNative,sourceAttestation:{...angelNative.sourceAttestation,ingestionId:"different-ingestion"}}),now:()=>NOW});
 await assert.rejects(mismatchedEvidence.getQuote(args),{code:"instrument_mismatch"});
 const mismatchedDigest=createUpstoxMarketDataAdapter({client:clientFor("upstox",upQuote),resolveInstrument:async()=>({...upNative,sourceAttestation:{...upNative.sourceAttestation,sourceSha256:"f".repeat(64)}}),now:()=>NOW});
 await assert.rejects(mismatchedDigest.getQuote(args),{code:"instrument_mismatch"});
 const mismatchedDate=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>({...angelNative,sourceAttestation:{...angelNative.sourceAttestation,sourceDate:"2026-11-23"}}),now:()=>NOW});
 await assert.rejects(mismatchedDate.getQuote(args),{code:"instrument_mismatch"});

 const wrongProvider=createAngelOneMarketDataAdapter({client:clientFor("angelone",angelQuote),resolveInstrument:async()=>({...angelNative,providerId:"upstox"}),now:()=>NOW});
 await assert.rejects(wrongProvider.getQuote(args),{code:"instrument_mismatch"});
});

test("rejects duplicate or reverse-ordered Upstox historical candles",async()=>{
 const c=clientFor("upstox",upQuote);
 c.getCandles=async()=>({status:"success",data:{candles:[
  [new Date(NOW-30000).toISOString(),123,125,122,124,100],
  [new Date(NOW-60000).toISOString(),123,125,122,124,100],
 ]}});
 const adapter=createUpstoxMarketDataAdapter({client:c,resolveInstrument:async()=>upNative,now:()=>NOW});
 await assert.rejects(adapter.getCandles(args),/not strictly chronological/);
});

test("Upstox and Angel One streams receive the exact provenance-bound native instrument mapping",async()=>{
 for(const provider of ["upstox","angelone"]){
  const native=provider==="upstox"?upNative:angelNative;
  const c=clientFor(provider,provider==="upstox"?upQuote:angelQuote);
  let received;
  c.openStream=async input=>{received=input;return {close(){},subscribe(){}};};
  const adapter=provider==="upstox"
   ?createUpstoxMarketDataAdapter({client:c,resolveInstrument:async()=>native,now:()=>NOW})
   :createAngelOneMarketDataAdapter({client:c,resolveInstrument:async()=>native,now:()=>NOW});
  const result=await adapter.openStream(args);
  assert.equal(received.nativeInstrument,native);
  assert.equal(received.nativeInstrument.instrumentId,args.instrumentId);
  assert.equal(received.nativeInstrument.exchange,args.exchange);
  assert.equal(result.instrumentId,args.instrumentId);
  assert.equal(result.exchange,args.exchange);
  if(provider==="upstox")assert.equal(received.nativeInstrument.instrumentKey,native.providerInstrumentKey);
  else assert.equal(received.nativeInstrument.symbolToken,native.providerInstrumentKey);
 }
});

test("Upstox adapter closes malformed but closable stream handles", async () => {
 const c = clientFor("upstox", upQuote);
 let closed = 0;
 c.openStream = async () => ({ close: async () => { closed += 1; } });
 const adapter = createUpstoxMarketDataAdapter({ client: c, resolveInstrument: async () => upNative, now: () => NOW });
 await assert.rejects(adapter.openStream(args), /closable stream/);
 assert.equal(closed, 1);
});


test("rejects stale and future-dated native instrument provenance for quotes and streams", async () => {
 for (const provider of ["upstox","angelone"]) {
  const native=provider==="upstox"?upNative:angelNative;
  const client=clientFor(provider,provider==="upstox"?upQuote:angelQuote);
  const makeAdapter=resolveInstrument=>provider==="upstox"
   ?createUpstoxMarketDataAdapter({client,resolveInstrument,attestor,now:()=>NOW})
   :createAngelOneMarketDataAdapter({client,resolveInstrument,attestor,now:()=>NOW});
  for (const sourceDate of ["2026-11-16","2026-11-25"]) {
   const invalid={...native,sourceDate,sourceAttestation:{...native.sourceAttestation,sourceDate}};
   const adapter=makeAdapter(async()=>invalid);
   await assert.rejects(adapter.getQuote(args),{code:"instrument_mismatch"});
   await assert.rejects(adapter.openStream(args),{code:"instrument_mismatch"});
  }
 }
});

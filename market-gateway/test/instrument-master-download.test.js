"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {gzipSync}=require("node:zlib");
const {downloadInstrumentMaster,downloadInstrumentMasterArtifact,downloadApprovedInstrumentMasterArtifact,downloadApprovedAngelOneInstrumentMasterArtifact,downloadApprovedFyersInstrumentMasterArtifact,attestDownloadedInstrumentMasterArtifact}=require("../lib/instrument-master-download");

function responseFor(bytes,{ok=true,chunkSize=4,url="https://data.example.test/master.gz",status=200,headers={}}={}){
 const chunks=[];
 for(let i=0;i<bytes.length;i+=chunkSize)chunks.push(bytes.subarray(i,i+chunkSize));
 let index=0;
 const values={"content-type":"application/gzip","content-encoding":"gzip","content-length":String(bytes.length),"etag":"\"fixture-v1\"","last-modified":"Sun, 29 Nov 2026 00:00:00 GMT",...headers};
 return {ok,url,status,headers:{get(name){return values[name.toLowerCase()]??null;}},body:{getReader(){return {
  async read(){return index<chunks.length?{done:false,value:chunks[index++]}:{done:true};},
  async cancel(){index=chunks.length;},
  releaseLock(){}
 };}}};
}
test("downloads and parses a valid compressed instrument master",async()=>{
 const bytes=gzipSync(Buffer.from(JSON.stringify([{instrument_key:"NSE_EQ|INE000000000",segment:"NSE_EQ"}])));
 assert.deepEqual(await downloadInstrumentMaster(responseFor(bytes)),[{instrument_key:"NSE_EQ|INE000000000",segment:"NSE_EQ"}]);
});
test("parses provider JSON that is not gzip-compressed",()=>{
 const {parseInstrumentMaster}=require("../lib/instrument-master-download");
 assert.deepEqual(parseInstrumentMaster(Buffer.from(JSON.stringify({"NSE:SBIN-EQ":{symTicker:"NSE:SBIN-EQ"}}))),{"NSE:SBIN-EQ":{symTicker:"NSE:SBIN-EQ"}});
});
test("captures exact raw bytes, digest, final URL and response metadata without parsing",async()=>{
 const bytes=gzipSync(Buffer.from(JSON.stringify([{instrument_key:"NSE_EQ|INE000000000"}])));
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes),{now:()=>1795910400000});
 assert.equal(artifact.sourceUrl,"https://data.example.test/master.gz");
 assert.equal(artifact.httpStatus,200);
 assert.equal(artifact.contentType,"application/gzip");
 assert.equal(artifact.contentEncoding,"gzip");
 assert.equal(artifact.contentLength,bytes.length);
 assert.equal(artifact.etag,'"fixture-v1"');
 assert.equal(artifact.capturedAtMs,1795910400000);
 assert.equal(artifact.byteLength,bytes.length);
 assert.equal(artifact.sha256,createHash("sha256").update(bytes).digest("hex"));
 assert.deepEqual(artifact.artifactBytes,bytes);
 assert.equal("payload" in artifact,false);
 assert.equal(Object.isFrozen(artifact),true);
});
test("returns defensive copies of captured bytes",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes));
 const exposed=artifact.artifactBytes;
 exposed.fill(0);
 assert.deepEqual(artifact.artifactBytes,bytes);
 assert.equal(artifact.sha256,createHash("sha256").update(artifact.artifactBytes).digest("hex"));
});

test("binds a captured artifact to the trusted attestor result",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes));
 let seen;
 const attestor={async attest(input){
  seen=input;
  return {providerId:input.providerId,sourceUrl:input.sourceUrl,
   sourceSha256:createHash("sha256").update(input.artifactBytes).digest("hex"),
   sourceVersion:input.sourceVersion,sourceDate:input.sourceDate,
   ingestionId:input.ingestionId,authorityId:"trusted-anchor",
   publicationReference:"official-publication-v1"};
 }};
 const result=await attestDownloadedInstrumentMasterArtifact({
  artifact,attestor,providerId:"upstox",sourceVersion:"v1",
  sourceDate:"2026-11-29",ingestionId:"ingest-000001"
 });
 assert.deepEqual(seen.artifactBytes,bytes);
 assert.equal(result.attestation.sourceSha256,artifact.sha256);
 assert.equal(result.attestation.authorityId,"trusted-anchor");
 assert.equal(Object.isFrozen(result),true);
});
test("rejects attestor output that does not bind to the captured bytes",async()=>{
 const artifact=await downloadInstrumentMasterArtifact(responseFor(gzipSync(Buffer.from("[]"))));
 const attestor={async attest(input){return {
  providerId:input.providerId,sourceUrl:input.sourceUrl,
  sourceSha256:"0".repeat(64),sourceVersion:input.sourceVersion,
  sourceDate:input.sourceDate,ingestionId:input.ingestionId,
  authorityId:"trusted-anchor",publicationReference:"publication"
 };}};
 await assert.rejects(attestDownloadedInstrumentMasterArtifact({
  artifact,attestor,providerId:"upstox",sourceVersion:"v1",
  sourceDate:"2026-11-29",ingestionId:"ingest-000001"
 }),/does not bind/);
});
test("requires a trusted attestor rather than promoting a local hash",async()=>{
 const artifact=await downloadInstrumentMasterArtifact(responseFor(gzipSync(Buffer.from("[]"))));
 await assert.rejects(attestDownloadedInstrumentMasterArtifact({
  artifact,providerId:"upstox",sourceVersion:"v1",
  sourceDate:"2026-11-29",ingestionId:"ingest-000001"
 }),/trusted attestor are required/);
});
test("does not label a locally hashed artifact as publisher-authenticated",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes));
 assert.equal("verified" in artifact,false);
 assert.equal("authorityId" in artifact,false);
});
test("rejects a non-HTTPS or missing final response URL for artifact capture",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 await assert.rejects(downloadInstrumentMasterArtifact(responseFor(bytes,{url:"http://data.example.test/master.gz"})),/final HTTPS source URL/);
 await assert.rejects(downloadInstrumentMasterArtifact(responseFor(bytes,{url:""})),/final HTTPS source URL/);
});
test("treats malformed content-length metadata as unavailable",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes,{headers:{"content-length":"12bytes"}}));
 assert.equal(artifact.contentLength,null);
});
test("rejects invalid capture clock",async()=>{
 const bytes=gzipSync(Buffer.from("[]"));
 await assert.rejects(downloadInstrumentMasterArtifact(responseFor(bytes),{now:()=>0}),/capture clock is invalid/);
});
test("rejects a compressed response that exceeds its byte budget while streaming",async()=>{
 const bytes=gzipSync(Buffer.from(JSON.stringify({payload:"123456789"})));
 await assert.rejects(downloadInstrumentMaster(responseFor(bytes),{maxCompressedBytes:8}),/compressed download exceeds/);
});
test("rejects a decompression bomb beyond the output budget",async()=>{
 const bytes=gzipSync(Buffer.from("x".repeat(4096)));
 await assert.rejects(downloadInstrumentMaster(responseFor(bytes),{maxDecompressedBytes:128}),/decompressed data exceeds/);
});
test("rejects failed, malformed gzip, and malformed JSON responses",async()=>{
 await assert.rejects(downloadInstrumentMaster(responseFor(Buffer.from(""),{ok:false})),/download failed/);
 await assert.rejects(downloadInstrumentMasterArtifact(responseFor(Buffer.from(""),{ok:false,status:403,url:"https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz"})),error=>error.code==="instrument_master_upstream_http_error"&&error.upstreamStatus===403&&/assets.upstox.com/.test(error.message));
 await assert.rejects(downloadInstrumentMaster(responseFor(Buffer.from("not gzip"))),/JSON payload is invalid/);
 await assert.rejects(downloadInstrumentMaster(responseFor(gzipSync(Buffer.from("{bad")))),/JSON payload is invalid/);
});

test("secure downloader fails closed without an exact provider URL allowlist",async()=>{
 await assert.rejects(downloadApprovedInstrumentMasterArtifact("https://assets.example.test/master.json.gz",{
  approvedSources:[],lookupAll:async()=>[{address:"8.8.8.8",family:4}]
 }),/allowlist is not configured/);
});

test("secure downloader rejects private DNS answers before opening an HTTPS socket",async()=>{
 const source="https://assets.example.test/master.json.gz";
 await assert.rejects(downloadApprovedInstrumentMasterArtifact(source,{
  approvedSources:[source],lookupAll:async()=>[{address:"10.0.0.8",family:4}]
 }),error=>error.code==="instrument_master_ssrf_blocked");
});

test("secure downloader rejects DNS rebinding between policy preflight and socket connection",async()=>{
 const source="https://assets.example.test/master.json.gz";
 let lookups=0;
 await assert.rejects(downloadApprovedInstrumentMasterArtifact(source,{
  approvedSources:[source],
  lookupAll:async()=>{
   lookups++;
   return [{address:lookups===1?"8.8.8.8":"127.0.0.1",family:4}];
  }
 }),error=>error.code==="instrument_master_ssrf_blocked");
 assert.equal(lookups,2);
});

test("does not parse untrusted artifact bytes until the trusted attestor has accepted the exact digest",async()=>{
 const bytes=Buffer.from("not a gzip artifact");
 const digest=createHash("sha256").update(bytes).digest("hex");
 const artifact={sourceUrl:"https://assets.example.test/master.json.gz",sha256:digest,byteLength:bytes.length,capturedAtMs:1795910400000,artifactBytes:bytes};
 let attestorCalls=0;
 const trusted={async attest(input){
  attestorCalls++;
  return {providerId:input.providerId,sourceUrl:input.sourceUrl,sourceSha256:digest,
   sourceVersion:input.sourceVersion,sourceDate:input.sourceDate,ingestionId:input.ingestionId,
   authorityId:"test-authority",publicationReference:"test-publication"};
 }};
 await assert.rejects(attestDownloadedInstrumentMasterArtifact({
  artifact,attestor:trusted,providerId:"upstox",sourceVersion:"v1",
  sourceDate:"2026-11-29",ingestionId:"ingest-test"
 }),/JSON payload is invalid/);
 assert.equal(attestorCalls,1);
});

test("captures malformed provider bytes without parsing them before trusted attestation",async()=>{
 const bytes=Buffer.from("provider-controlled-not-gzip");
 const artifact=await downloadInstrumentMasterArtifact(responseFor(bytes));
 assert.deepEqual(artifact.artifactBytes,bytes);
 let attestorCalls=0;
 const attestor={async attest(input){
  attestorCalls++;
  return {providerId:input.providerId,sourceUrl:input.sourceUrl,
   sourceSha256:createHash("sha256").update(input.artifactBytes).digest("hex"),
   sourceVersion:input.sourceVersion,sourceDate:input.sourceDate,
   ingestionId:input.ingestionId,authorityId:"trusted-anchor",
   publicationReference:"official-publication-v1"};
 }};
 await assert.rejects(attestDownloadedInstrumentMasterArtifact({
  artifact,attestor,providerId:"upstox",sourceVersion:"v1",
  sourceDate:"2026-11-29",ingestionId:"ingest-000001"
 }),/JSON payload is invalid/);
 assert.equal(attestorCalls,1);
});

test("Angel One secure downloader enforces its exact official source allowlist",async()=>{
 await assert.rejects(downloadApprovedAngelOneInstrumentMasterArtifact("https://attacker.example/OpenAPIScripMaster.json",{
  lookupAll:async()=>{throw new Error("DNS must not be reached");}
 }),/not an explicitly approved exact source/);
});

test("FYERS secure downloader enforces its exact segment URL allowlist",async()=>{
 await assert.rejects(downloadApprovedFyersInstrumentMasterArtifact("https://public.fyers.in/sym_details/NSE_CM.csv",{
  lookupAll:async()=>{throw new Error("DNS must not be reached");}
 }),/not an explicitly approved exact source/);
});

test("FYERS secure downloader blocks private DNS before opening a socket",async()=>{
 const source="https://public.fyers.in/sym_details/NSE_CM_sym_master.json";
 await assert.rejects(downloadApprovedFyersInstrumentMasterArtifact(source,{
  lookupAll:async()=>[{address:"10.0.0.10",family:4}]
 }),error=>error.code==="instrument_master_ssrf_blocked");
});

test("retains bounded safe upstream response headers for HTTP failure diagnosis",async()=>{
 const errorResponse=responseFor(Buffer.from("denied"),{
  ok:false,status:403,url:"https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
  headers:{server:"cloudflare","cf-ray":"abc123","x-request-id":"request-456","content-type":"text/html","x-correlation-id":"bad\r\nInjected: yes"}
 });
 await assert.rejects(downloadInstrumentMasterArtifact(errorResponse),error=>{
  assert.equal(error.code,"instrument_master_upstream_http_error");
  assert.match(error.message,/HTTP 403/);
  assert.match(error.message,/server=cloudflare/);
  assert.match(error.message,/cf-ray=abc123/);
  assert.match(error.message,/x-request-id=request-456/);
  assert.match(error.message,/x-correlation-id=bad Injected: yes/);
  assert.doesNotMatch(error.message,/[\\r\\n]/);
  return true;
 });
});

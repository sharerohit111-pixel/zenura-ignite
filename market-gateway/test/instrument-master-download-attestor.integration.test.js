"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {createInstrumentMasterArtifactAttestor}=require("../lib/instrument-master-artifact-attestation");

const bytes=Buffer.from("immutable-provider-master-artifact");
const sha256=createHash("sha256").update(bytes).digest("hex");
const input={
 providerId:"upstox",artifactBytes:bytes,
 sourceUrl:"https://official.example.test/instruments/master.gz",
 sourceVersion:"2026-11-29-v1",sourceDate:"2026-11-29",
 ingestionId:"ingest-000001"
};
function trustedVerifier(extra={}) {
 return async value=>({
  verified:true,authorityId:"reviewed-authority",
  publicationReference:"publisher-manifest-2026-11-29",
  ...extra
 });
}

test("attestor verifies the exact original bytes and returns a digest-bound attestation",async()=>{
 let observed;
 const attestor=createInstrumentMasterArtifactAttestor({
  verifySourceArtifact:async value=>{observed=value;return trustedVerifier() (value);},
  now:()=>1795910400000
 });
 const result=await attestor.attest(input);
 assert.deepEqual(observed.artifactBytes,bytes);
 assert.equal(observed.sha256,sha256);
 assert.equal(result.sourceSha256,sha256);
 assert.equal(result.providerId,input.providerId);
 assert.equal(result.sourceUrl,input.sourceUrl);
 assert.equal(result.sourceVersion,input.sourceVersion);
 assert.equal(result.sourceDate,input.sourceDate);
 assert.equal(result.ingestionId,input.ingestionId);
 assert.equal(result.authorityId,"reviewed-authority");
 assert.equal(result.publicationReference,"publisher-manifest-2026-11-29");
 assert.equal(result.attestedAtMs,1795910400000);
 assert.equal(Object.isFrozen(result),true);
});

test("attestor passes an isolated byte copy to the verifier",async()=>{
 let verifierBytes;
 const attestor=createInstrumentMasterArtifactAttestor({
  verifySourceArtifact:async value=>{verifierBytes=value.artifactBytes;value.artifactBytes.fill(0);return {verified:true,authorityId:"authority",publicationReference:"publication"};}
 });
 await attestor.attest(input);
 assert.notDeepEqual(verifierBytes,bytes);
 assert.deepEqual(input.artifactBytes,bytes);
});

test("fails closed when no trusted verifier is configured",()=>{
 assert.throws(()=>createInstrumentMasterArtifactAttestor(),/trusted source-artifact verifier/);
});

test("fails closed when verifier rejects the artifact",async()=>{
 const attestor=createInstrumentMasterArtifactAttestor({verifySourceArtifact:async()=>({verified:false})});
 await assert.rejects(attestor.attest(input),error=>error.code==="instrument_master_unverified");
});

test("fails closed when verifier throws",async()=>{
 const attestor=createInstrumentMasterArtifactAttestor({verifySourceArtifact:async()=>{throw new Error("signature invalid");}});
 await assert.rejects(attestor.attest(input),error=>error.code==="instrument_master_unverified");
});

test("requires authority and publication reference from trusted verifier",async()=>{
 for(const verification of [
  {verified:true,publicationReference:"publication"},
  {verified:true,authorityId:"authority"},
  {verified:false,authorityId:"authority",publicationReference:"publication"}
 ]) {
  const attestor=createInstrumentMasterArtifactAttestor({verifySourceArtifact:async()=>verification});
  await assert.rejects(attestor.attest(input),error=>error.code==="instrument_master_unverified");
 }
});

test("rejects invalid provider, URL, version, date, ingestion identity and empty bytes",async()=>{
 const attestor=createInstrumentMasterArtifactAttestor({verifySourceArtifact:trustedVerifier()});
 const cases=[
  {providerId:"Upstox"},
  {sourceUrl:"http://official.example.test/master.gz"},
  {sourceUrl:"https://"},
  {sourceVersion:" "},
  {sourceDate:"2026-02-29"},
  {sourceDate:"2026-11-30T00:00:00Z"},
  {ingestionId:"short"},
  {artifactBytes:Buffer.alloc(0)}
 ];
 for(const patch of cases) {
  await assert.rejects(attestor.attest({...input,...patch}),error=>error.code==="instrument_master_unverified");
 }
});

test("rejects invalid attestation clock",async()=>{
 const attestor=createInstrumentMasterArtifactAttestor({verifySourceArtifact:trustedVerifier(),now:()=>0});
 await assert.rejects(attestor.attest(input),error=>error.code==="instrument_master_unverified");
});

test("does not treat local SHA-256 as proof without verifier approval",async()=>{
 let verifierInput;
 const attestor=createInstrumentMasterArtifactAttestor({
  verifySourceArtifact:async value=>{verifierInput=value;return {verified:false};}
 });
 await assert.rejects(attestor.attest(input),error=>error.code==="instrument_master_unverified");
 assert.equal(verifierInput.sha256,sha256);
});

const {gzipSync}=require("node:zlib");
const {
 downloadInstrumentMasterArtifact,
 attestDownloadedInstrumentMasterArtifact
}=require("../lib/instrument-master-download");

test("captured download envelope flows through the real trusted attestor without changing bytes",async()=>{
 const compressed=gzipSync(Buffer.from(JSON.stringify([{instrument_key:"NSE_EQ|INE000000000"}])));
 let verifiedInput;
 const response={
  ok:true,status:200,url:input.sourceUrl,
  headers:{get(name){return ({
   "content-type":"application/gzip",
   "content-encoding":"gzip",
   "content-length":String(compressed.length),
   etag:'"master-v1"',
   "last-modified":"Sun, 29 Nov 2026 00:00:00 GMT"
  })[name.toLowerCase()]??null;}},
  body:{getReader(){
   let sent=false;
   return {
    async read(){if(sent)return {done:true};sent=true;return {done:false,value:compressed};},
    async cancel(){sent=true;},
    releaseLock(){}
   };
  }}
 };
 const artifact=await downloadInstrumentMasterArtifact(response,{now:()=>1795910400000});
 const attestor=createInstrumentMasterArtifactAttestor({
  verifySourceArtifact:async value=>{
   verifiedInput=value;
   return {verified:true,authorityId:"reviewed-authority",publicationReference:"publisher-manifest-2026-11-29"};
  },
  now:()=>1795910401000
 });
 const result=await attestDownloadedInstrumentMasterArtifact({
  artifact,attestor,providerId:input.providerId,
  sourceVersion:input.sourceVersion,sourceDate:input.sourceDate,
  ingestionId:input.ingestionId
 });
 assert.deepEqual(verifiedInput.artifactBytes,compressed);
 assert.equal(verifiedInput.sha256,artifact.sha256);
 assert.equal(result.attestation.sourceSha256,artifact.sha256);
 assert.equal(result.attestation.sourceUrl,input.sourceUrl);
 assert.deepEqual(result.artifact.payload,[{instrument_key:"NSE_EQ|INE000000000"}]);
});


test("snapshots caller-controlled artifact metadata exactly once before async verification",async()=>{
 const compressed=gzipSync(Buffer.from(JSON.stringify([{instrument_key:"NSE_EQ|INE000000000"}])));
 let changed=false;
 const counts={sourceUrl:0,sha256:0,byteLength:0,capturedAtMs:0,artifactBytes:0};
 const artifact={
  get sourceUrl(){counts.sourceUrl++;return changed?"https://attacker.example/replaced.gz":input.sourceUrl;},
  get sha256(){counts.sha256++;return changed?"0".repeat(64):createHash("sha256").update(compressed).digest("hex");},
  get byteLength(){counts.byteLength++;return changed?1:compressed.length;},
  get capturedAtMs(){counts.capturedAtMs++;return changed?1:1795910400000;},
  get artifactBytes(){counts.artifactBytes++;return Buffer.from(compressed);}
 };
 const attestor={attest:async value=>{
  changed=true;
  return {providerId:value.providerId,sourceUrl:value.sourceUrl,sourceSha256:createHash("sha256").update(value.artifactBytes).digest("hex"),sourceVersion:value.sourceVersion,sourceDate:value.sourceDate,ingestionId:value.ingestionId,authorityId:"reviewed-authority",publicationReference:"publisher-manifest-2026-11-29",attestedAtMs:1795910401000};
 }};
 const result=await attestDownloadedInstrumentMasterArtifact({artifact,attestor,providerId:input.providerId,sourceVersion:input.sourceVersion,sourceDate:input.sourceDate,ingestionId:input.ingestionId});
 assert.equal(result.artifact.sourceUrl,input.sourceUrl);
 assert.equal(result.artifact.capturedAtMs,1795910400000);
 assert.deepEqual(result.artifact.artifactBytes,compressed);
 assert.deepEqual(counts,{sourceUrl:1,sha256:1,byteLength:1,capturedAtMs:1,artifactBytes:1});
});

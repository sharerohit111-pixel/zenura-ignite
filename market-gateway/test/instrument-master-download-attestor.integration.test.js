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

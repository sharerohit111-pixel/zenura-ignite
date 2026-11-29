"use strict";
const {createHash}=require("node:crypto");
const {gunzipSync}=require("node:zlib");

const MAX_COMPRESSED_BYTES=64*1024*1024;
const MAX_DECOMPRESSED_BYTES=256*1024*1024;

async function readBoundedBody(response,{maxCompressedBytes=MAX_COMPRESSED_BYTES}={}){
 if(!response?.body||typeof response.body.getReader!=="function")
  throw new Error("Instrument master response body is unavailable.");
 const reader=response.body.getReader(),chunks=[];
 let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value)continue;
   total+=value.byteLength;
   if(total>maxCompressedBytes){
    await reader.cancel().catch(()=>{});
    throw new Error("Instrument master compressed download exceeds the safe size limit.");
   }
   chunks.push(Buffer.from(value));
  }
 }finally{
  reader.releaseLock();
 }
 return Buffer.concat(chunks,total);
}

function parseInstrumentMaster(compressed,{maxDecompressedBytes=MAX_DECOMPRESSED_BYTES}={}){
 let json;
 try{
  json=gunzipSync(compressed,{maxOutputLength:maxDecompressedBytes}).toString("utf8");
 }catch(error){
  if(error?.code==="ERR_BUFFER_TOO_LARGE")
   throw new Error("Instrument master decompressed data exceeds the safe size limit.");
  throw new Error("Instrument master gzip payload is invalid.");
 }
 try{return JSON.parse(json);}
 catch{throw new Error("Instrument master JSON payload is invalid.");}
}

function responseMetadata(response){
 const sourceUrl=typeof response.url==="string"?response.url:"";
 let parsed;
 try{parsed=new URL(sourceUrl);}catch{}
 if(!parsed||parsed.protocol!=="https:"||!parsed.hostname)
  throw new Error("Instrument master final HTTPS source URL is required.");
 const header=name=>typeof response.headers?.get==="function"?response.headers.get(name)||null:null;
 const rawLength=header("content-length");
 const contentLength=rawLength!==null&&/^[0-9]+$/.test(rawLength)?Number(rawLength):null;
 return Object.freeze({
  sourceUrl:parsed.href,
  httpStatus:Number.isInteger(response.status)?response.status:null,
  contentType:header("content-type"),
  contentEncoding:header("content-encoding"),
  contentLength:Number.isSafeInteger(contentLength)?contentLength:null,
  etag:header("etag"),
  lastModified:header("last-modified")
 });
}

async function downloadInstrumentMaster(response,{
 maxCompressedBytes=MAX_COMPRESSED_BYTES,
 maxDecompressedBytes=MAX_DECOMPRESSED_BYTES
}={}){
 if(!response?.ok)throw new Error("Upstox instrument master download failed.");
 const compressed=await readBoundedBody(response,{maxCompressedBytes});
 return parseInstrumentMaster(compressed,{maxDecompressedBytes});
}

/**
 * Captures the exact downloaded response bytes and transport metadata before
 * parsing. The SHA-256 identifies these received bytes; it does not authenticate
 * the publisher. Callers must pass artifactBytes to a separately trusted
 * verifier before claiming publisher authenticity.
 */
async function downloadInstrumentMasterArtifact(response,{
 maxCompressedBytes=MAX_COMPRESSED_BYTES,
 maxDecompressedBytes=MAX_DECOMPRESSED_BYTES,
 now=()=>Date.now()
}={}){
 if(!response?.ok)throw new Error("Upstox instrument master download failed.");
 if(typeof now!=="function")throw new TypeError("Artifact capture clock must be a function.");
 const metadata=responseMetadata(response);
 const artifactBytes=await readBoundedBody(response,{maxCompressedBytes});
 const capturedAtMs=now();
 if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0)
  throw new Error("Instrument master capture clock is invalid.");
 const sha256=createHash("sha256").update(artifactBytes).digest("hex");
 const payload=parseInstrumentMaster(artifactBytes,{maxDecompressedBytes});
 const capturedBytes=Buffer.from(artifactBytes);
 return Object.freeze({
  ...metadata,
  capturedAtMs,
  byteLength:capturedBytes.byteLength,
  sha256,
  get artifactBytes(){return Buffer.from(capturedBytes);},
  payload
 });
}

/**
 * Sends the exact captured artifact to the separately configured trusted
 * attestor. A local digest alone never creates an authenticated attestation.
 */
async function attestDownloadedInstrumentMasterArtifact({
 artifact,attestor,providerId,sourceVersion,sourceDate,ingestionId
}={}){
 if(!artifact||typeof artifact!=="object"||
    typeof artifact.sourceUrl!=="string"||
    typeof artifact.sha256!=="string"||!/^[a-f0-9]{64}$/.test(artifact.sha256)||
    !Number.isSafeInteger(artifact.byteLength)||artifact.byteLength<=0||
    typeof attestor?.attest!=="function"){
  throw new TypeError("A captured instrument-master artifact and trusted attestor are required.");
 }
 // Snapshot every field and the exact bytes before crossing the asynchronous
 // verifier boundary. Never re-read a caller-controlled artifact after await:
 // a mutable getter/object could otherwise swap the bytes before parsing.
 const sourceUrl=artifact.sourceUrl;
 const sourceSha256=artifact.sha256;
 const byteLength=artifact.byteLength;
 const capturedAtMs=artifact.capturedAtMs;
 const bytes=Buffer.from(artifact.artifactBytes||[]);
 if(!Buffer.isBuffer(bytes)||bytes.byteLength!==byteLength||
    !Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0||
    createHash("sha256").update(bytes).digest("hex")!==sourceSha256){
  throw new Error("Captured instrument-master artifact bytes do not match their recorded digest.");
 }
 const verifiedArtifact=Object.freeze({
  sourceUrl,sha256:sourceSha256,byteLength,capturedAtMs,
  // Preserve the historical parsed-payload view, but derive it from the
  // verified snapshot rather than the caller-controlled original object.
  payload:parseInstrumentMaster(bytes),
  get artifactBytes(){return Buffer.from(bytes);}
 });
 const attestation=await attestor.attest({
  providerId,artifactBytes:Buffer.from(bytes),sourceUrl,
  sourceVersion,sourceDate,ingestionId
 });
 if(!attestation||attestation.providerId!==providerId||
    attestation.sourceUrl!==artifact.sourceUrl||
    attestation.sourceSha256!==artifact.sha256||
    attestation.sourceVersion!==sourceVersion||
    attestation.sourceDate!==sourceDate||
    attestation.ingestionId!==ingestionId||
    typeof attestation.authorityId!=="string"||!attestation.authorityId.trim()||
    typeof attestation.publicationReference!=="string"||!attestation.publicationReference.trim()){
  throw new Error("Trusted attestation does not bind to the captured instrument-master artifact.");
 }
 return Object.freeze({artifact:verifiedArtifact,attestation});
}

module.exports={
 downloadInstrumentMaster,
 parseInstrumentMaster,
 downloadInstrumentMasterArtifact,
 attestDownloadedInstrumentMasterArtifact,
 MAX_COMPRESSED_BYTES,
 MAX_DECOMPRESSED_BYTES
};

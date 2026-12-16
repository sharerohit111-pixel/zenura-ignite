"use strict";
const {createHash}=require("node:crypto");
const {gunzipSync}=require("node:zlib");
const {createPinnedHttpsFetch,resolvePublicAddress}=require("./instrument-master-pinned-https");
const {fetchApprovedInstrumentMaster}=require("./instrument-master-url-policy");
const {UPSTOX_INSTRUMENT_MASTER_URLS,ANGEL_ONE_INSTRUMENT_MASTER_URLS,FYERS_INSTRUMENT_MASTER_URLS}=require("./instrument-master-provider-sources");

const MAX_COMPRESSED_BYTES=64*1024*1024;
const MAX_DECOMPRESSED_BYTES=256*1024*1024;
const FYERS_NSE_FO_URL="https://public.fyers.in/sym_details/NSE_FO_sym_master.json";
const FYERS_NSE_FO_MAX_BYTES=112*1024*1024;
// Captured buffers remain private; public getters still return defensive copies.
const capturedArtifactBuffers=new WeakMap();

async function readBoundedBody(response,{maxCompressedBytes=MAX_COMPRESSED_BYTES}={}){
 if(!response?.body||typeof response.body.getReader!=="function")
  throw new Error("Instrument master response body is unavailable.");
 const reader=response.body.getReader(),chunks=[];
 const declared=response.headers?.get?.("content-length");
 const encoding=response.headers?.get?.("content-encoding");
 const declaredSize=typeof declared==="string"&&/^[0-9]{1,15}$/.test(declared)?Number(declared):0;
 const direct=(!encoding||encoding==="identity")&&declaredSize>16*1024*1024&&declaredSize<=maxCompressedBytes?Buffer.allocUnsafe(declaredSize):null;
 let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value)continue;
   total+=value.byteLength;
   if(total>maxCompressedBytes){
    await reader.cancel().catch(()=>{});
    const source=(()=>{try{const u=new URL(response.url);return u.hostname+u.pathname;}catch{return "unknown";}})();
    const declared=response.headers?.get?.("content-length");
    const declaredSize=typeof declared==="string"&&/^[0-9]{1,15}$/.test(declared)?declared:"unknown";
    throw Object.assign(new Error("Instrument master compressed download exceeds the safe size limit. source="+source.replace(/[^a-zA-Z0-9.\/_-]/g,"").slice(0,240)+" receivedBytes="+total+" limitBytes="+maxCompressedBytes+" declaredBytes="+declaredSize),{code:"instrument_master_size_limit"});
   }
   if(direct){
    if(total>direct.length){await reader.cancel().catch(()=>{});throw new Error("Instrument master body exceeds its declared content length.");}
    direct.set(value,total-value.byteLength);
   }else chunks.push(Buffer.from(value));
  }
 }finally{
  reader.releaseLock();
 }
 if(direct){if(total!==direct.length)throw new Error("Instrument master body does not match its declared content length.");return direct;}
 return Buffer.concat(chunks,total);
}

function parseInstrumentMaster(compressed,{maxDecompressedBytes=MAX_DECOMPRESSED_BYTES}={}){
 let json;
 const bytes=Buffer.isBuffer(compressed)?compressed:Buffer.from(compressed||[]);
 try{
  if(bytes.byteLength>maxDecompressedBytes)
   throw Object.assign(new Error("Instrument master payload exceeds the safe size limit."),{code:"ERR_BUFFER_TOO_LARGE"});
  const isGzip=bytes.byteLength>=2&&bytes[0]===0x1f&&bytes[1]===0x8b;
  json=(isGzip?gunzipSync(bytes,{maxOutputLength:maxDecompressedBytes}):bytes).toString("utf8");
 }catch(error){
  if(error?.code==="ERR_BUFFER_TOO_LARGE")
   throw new Error("Instrument master decompressed data exceeds the safe size limit.");
  throw new Error("Instrument master compressed payload is invalid.");
 }
 try{return JSON.parse(json);}
 catch{throw new Error("Instrument master JSON payload is invalid.");}
}

function safeUpstreamResponseDiagnostics(response){
 const names=["server","via","cf-ray","x-request-id","x-correlation-id","x-cache","retry-after","content-type"];
 const values=[];
 for(const name of names){
  const raw=typeof response?.headers?.get==="function"?response.headers.get(name):null;
  if(typeof raw!=="string"||!raw.trim())continue;
  const safe=raw.replace(/[\r\n\t]/g," ").replace(/[^\x20-\x7e]/g,"").replace(/\s+/g," ").trim().slice(0,120);
  if(safe)values.push(name+"="+safe);
 }
 return values.length?"; response "+values.join("; "):"";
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
 if(!response?.ok){
  const status=Number.isInteger(response?.status)?response.status:"unknown";
  const sourceHost=(()=>{try{return new URL(response?.url||"").hostname;}catch{return "unknown";}})();
  throw Object.assign(new Error("Upstox instrument master download failed (HTTP "+status+", host "+sourceHost+")"+safeUpstreamResponseDiagnostics(response)+"."),{
   code:"instrument_master_upstream_http_error",status:502,upstreamStatus:Number.isInteger(response?.status)?response.status:null
  });
 }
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
 if(!response?.ok){
  const status=Number.isInteger(response?.status)?response.status:"unknown";
  const sourceHost=(()=>{try{return new URL(response?.url||"").hostname;}catch{return "unknown";}})();
  throw Object.assign(new Error("Upstox instrument master download failed (HTTP "+status+", host "+sourceHost+")"+safeUpstreamResponseDiagnostics(response)+"."),{
   code:"instrument_master_upstream_http_error",status:502,upstreamStatus:Number.isInteger(response?.status)?response.status:null
  });
 }
 if(typeof now!=="function")throw new TypeError("Artifact capture clock must be a function.");
 const metadata=responseMetadata(response);
 const artifactBytes=await readBoundedBody(response,{maxCompressedBytes});
 const capturedAtMs=now();
 if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0)
  throw new Error("Instrument master capture clock is invalid.");
 const sha256=createHash("sha256").update(artifactBytes).digest("hex");
 // Capture bytes only. Do not decompress or parse provider-controlled content
 // until a separately trusted attestor has accepted this exact byte snapshot.
 const capturedBytes=artifactBytes; // exclusive buffer returned by readBoundedBody
 const captured=Object.freeze({
  ...metadata,
  capturedAtMs,
  byteLength:capturedBytes.byteLength,
  sha256,
  get artifactBytes(){return Buffer.from(capturedBytes);}
 });
 capturedArtifactBuffers.set(captured,capturedBytes);
 return captured;
}

/**
 * Sends the exact captured artifact to the separately configured trusted
 * attestor. A local digest alone never creates an authenticated attestation.
 */
async function attestDownloadedInstrumentMasterArtifact({
 artifact,attestor,providerId,sourceVersion,sourceDate,ingestionId
}={}){
 if(!artifact||typeof artifact!=="object"||typeof attestor?.attest!=="function"){
  throw new TypeError("A captured instrument-master artifact and trusted attestor are required.");
 }
 // Snapshot every caller-controlled field exactly once before validation or
 // the asynchronous verifier boundary. Never re-read the original artifact.
 const sourceUrl=artifact.sourceUrl;
 const sourceSha256=artifact.sha256;
 const byteLength=artifact.byteLength;
 const capturedAtMs=artifact.capturedAtMs;
 const bytes=capturedArtifactBuffers.get(artifact)||Buffer.from(artifact.artifactBytes||[]);
 if(typeof sourceUrl!=="string"||
    typeof sourceSha256!=="string"||!/^[a-f0-9]{64}$/.test(sourceSha256)||
    !Number.isSafeInteger(byteLength)||byteLength<=0||
    !Buffer.isBuffer(bytes)||bytes.byteLength!==byteLength||
    !Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0||
    createHash("sha256").update(bytes).digest("hex")!==sourceSha256){
  throw new Error("Captured instrument-master artifact bytes do not match their recorded digest.");
 }
 const attestation=await attestor.attest({
  providerId,artifactBytes:Buffer.from(bytes),sourceUrl,
  sourceVersion,sourceDate,ingestionId,httpStatus:artifact.httpStatus
 });
 if(!attestation||attestation.providerId!==providerId||
    attestation.sourceUrl!==sourceUrl||
    attestation.sourceSha256!==sourceSha256||
    attestation.sourceVersion!==sourceVersion||
    attestation.sourceDate!==sourceDate||
    attestation.ingestionId!==ingestionId||
    typeof attestation.authorityId!=="string"||!attestation.authorityId.trim()||
    typeof attestation.publicationReference!=="string"||!attestation.publicationReference.trim()){
  throw new Error("Trusted attestation does not bind to the captured instrument-master artifact.");
 }
 const verifiedArtifact=Object.freeze({
  sourceUrl,sha256:sourceSha256,byteLength,capturedAtMs,
  // Parse only after trusted attestation succeeds; malformed or hostile bytes
  // never reach a provider parser before the authenticity boundary.
  payload:parseInstrumentMaster(bytes),
  get artifactBytes(){return Buffer.from(bytes);}
 });
 return Object.freeze({artifact:verifiedArtifact,attestation});
}


/**
 * Secure Upstox-style gzip JSON downloader. The transport resolves and validates
 * every DNS answer, pins the selected public IP at socket-connect time, and
 * retains TLS hostname verification. No ordinary global fetch is accepted.
 */
async function downloadApprovedInstrumentMasterArtifact(sourceUrl,{
 approvedSources,lookupAll,timeoutMs=15000,dnsTimeoutMs=5000,now=()=>Date.now(),
 maxCompressedBytes=MAX_COMPRESSED_BYTES,maxDecompressedBytes=MAX_DECOMPRESSED_BYTES
}={}){
 const fetchPinned=createPinnedHttpsFetch(lookupAll?{lookupAll,dnsTimeoutMs}:{dnsTimeoutMs});
 const response=await fetchApprovedInstrumentMaster(fetchPinned,sourceUrl,{
  approvedSources,
  validateTarget:({hostname})=>resolvePublicAddress(hostname,lookupAll,{dnsTimeoutMs}),
  timeoutSignal:ms=>AbortSignal.timeout(ms),
  timeoutMs
 });
 return downloadInstrumentMasterArtifact(response,{maxCompressedBytes,maxDecompressedBytes,now});
}

async function downloadApprovedUpstoxInstrumentMasterArtifact(sourceUrl,options={}) {
 return downloadApprovedInstrumentMasterArtifact(sourceUrl,{...options,approvedSources:UPSTOX_INSTRUMENT_MASTER_URLS});
}
async function downloadApprovedAngelOneInstrumentMasterArtifact(sourceUrl,options={}) {
 return downloadApprovedInstrumentMasterArtifact(sourceUrl,{...options,approvedSources:ANGEL_ONE_INSTRUMENT_MASTER_URLS});
}
async function downloadApprovedFyersInstrumentMasterArtifact(sourceUrl,options={}) {
 const maxCompressedBytes=options.maxCompressedBytes ?? (sourceUrl===FYERS_NSE_FO_URL?FYERS_NSE_FO_MAX_BYTES:MAX_COMPRESSED_BYTES);
 return downloadApprovedInstrumentMasterArtifact(sourceUrl,{...options,maxCompressedBytes,approvedSources:FYERS_INSTRUMENT_MASTER_URLS});
}

module.exports={
 downloadInstrumentMaster,
 downloadApprovedInstrumentMasterArtifact,
 downloadApprovedUpstoxInstrumentMasterArtifact,
 downloadApprovedAngelOneInstrumentMasterArtifact,
 downloadApprovedFyersInstrumentMasterArtifact,
 parseInstrumentMaster,
 downloadInstrumentMasterArtifact,
 attestDownloadedInstrumentMasterArtifact,
 MAX_COMPRESSED_BYTES,
 MAX_DECOMPRESSED_BYTES
};

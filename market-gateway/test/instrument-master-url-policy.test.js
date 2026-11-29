"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {fetchApprovedInstrumentMaster,canonicalHttpsUrl}=require("../lib/instrument-master-url-policy");
const SOURCE="https://assets.example.test/path/master.json.gz";
function deps(overrides={}) {
 const calls={target:[],fetch:[]};
 const fetchImpl=async(url,options)=>{calls.fetch.push({url,options});return {ok:true,url,status:200,body:{cancel:async()=>{}}};};
 const result={calls,approvedSources:[SOURCE],validateTarget:async target=>{calls.target.push(target);},
  timeoutSignal:ms=>({timeoutMs:ms}),fetchImpl,...overrides};
 // Mark only the deterministic test transports as enforcing the network boundary.
 Object.defineProperty(result.fetchImpl,"networkGuardEnforced",{value:true,configurable:true});
 return result;
}
test("canonicalizes credential-free HTTPS source",()=>{
 assert.equal(canonicalHttpsUrl("https://ASSETS.example.test/path/master.json.gz").href,SOURCE);
 for(const value of ["http://assets.example.test/path/master.json.gz","https://user:pass@assets.example.test/path/master.json.gz","https://assets.example.test:8443/path/master.json.gz","https://assets.example.test/path/master.json.gz#fragment"]) assert.throws(()=>canonicalHttpsUrl(value));
});
test("requires exact full URL allowlist and network guard before fetching",async()=>{
 const d=deps(),response=await fetchApprovedInstrumentMaster(d.fetchImpl,SOURCE,d);
 assert.equal(response.ok,true);assert.equal(d.calls.target.length,1);
 assert.equal(d.calls.target[0].hostname,"assets.example.test");
 assert.equal(d.calls.fetch.length,1);assert.equal(d.calls.fetch[0].options.redirect,"error");
 assert.equal(d.calls.fetch[0].options.signal.timeoutMs,15000);
});
test("rejects unlisted host, path and query before network access",async()=>{
 for(const url of ["https://evil.example.test/path/master.json.gz","https://assets.example.test/other/master.json.gz","https://assets.example.test/path/master.json.gz?download=1"]) {
  const d=deps();await assert.rejects(fetchApprovedInstrumentMaster(d.fetchImpl,url,d),/not an explicitly approved exact source/);
  assert.equal(d.calls.fetch.length,0);assert.equal(d.calls.target.length,0);
 }
});
test("rejects a non-default HTTPS port before network access",async()=>{
 const d=deps();
 await assert.rejects(fetchApprovedInstrumentMaster(d.fetchImpl,"https://assets.example.test:444/path/master.json.gz",d),/default port/);
 assert.equal(d.calls.fetch.length,0);assert.equal(d.calls.target.length,0);
});
test("fails closed when allowlist or network guard is missing",async()=>{
 const d=deps({approvedSources:[]});await assert.rejects(fetchApprovedInstrumentMaster(d.fetchImpl,SOURCE,d),/allowlist is not configured/);
 const noGuard=deps({validateTarget:undefined});await assert.rejects(fetchApprovedInstrumentMaster(noGuard.fetchImpl,SOURCE,noGuard),/network guard is not configured/);
});
test("does not follow redirects",async()=>{
 const d=deps({fetchImpl:async(url,options)=>{d.calls.fetch.push({url,options});throw Object.assign(new Error("redirect rejected"),{name:"TypeError"});}});
 await assert.rejects(fetchApprovedInstrumentMaster(d.fetchImpl,SOURCE,d),error=>error.code==="instrument_master_upstream_unavailable"&&/redirect/.test(error.message));
 assert.equal(d.calls.fetch[0].options.redirect,"error");
});
test("rejects response final URL mismatch",async()=>{
 const d=deps({fetchImpl:async()=>({ok:true,url:"https://evil.example.test/collect",body:{cancel:async()=>{}}})});
 await assert.rejects(fetchApprovedInstrumentMaster(d.fetchImpl,SOURCE,d),/differs from the approved exact source/);
});

test("rejects ordinary fetch implementations without connection-level DNS pinning",async()=>{
 const d=deps();
 const ordinary=async()=>({ok:true,url:SOURCE});
 await assert.rejects(fetchApprovedInstrumentMaster(ordinary,SOURCE,d),/DNS-pinned public-address networking/);
 assert.equal(d.calls.target.length,0);
});

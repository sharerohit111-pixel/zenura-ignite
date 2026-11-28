"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PROVIDER_EVIDENCE_CAPABILITIES,createBrokerConversionAdapters}=require("../lib/affiliate-provider-adapters");

test("provider conversion capabilities match documented public evidence boundaries",()=>{
 assert.equal(PROVIDER_EVIDENCE_CAPABILITIES.upstox.status,"unavailable");
 assert.equal(PROVIDER_EVIDENCE_CAPABILITIES.fyers.status,"dashboard_only");
 assert.equal(PROVIDER_EVIDENCE_CAPABILITIES.angel_one.status,"dashboard_only");
 for(const capability of Object.values(PROVIDER_EVIDENCE_CAPABILITIES)){
  assert.match(capability.evidence,/no public|no documented/i);
  assert.match(capability.code,/conversion_/);
 }
});

test("each broker adapter rejects order webhook or unsupported payloads without fabricating a conversion",async()=>{
 const adapters=createBrokerConversionAdapters();
 for(const broker of ["upstox","fyers","angel_one"]){
  await assert.rejects(
   adapters[broker].verifyWebhook({body:{status:"COMPLETE",order_id:"fake-order"}}),
   error=>error.status===503&&error.code===PROVIDER_EVIDENCE_CAPABILITIES[broker].code
  );
 }
});

test("adapter registry exposes only the three supported broker identifiers",()=>{
 assert.deepEqual(Object.keys(createBrokerConversionAdapters()),["upstox","fyers","angel_one"]);
});

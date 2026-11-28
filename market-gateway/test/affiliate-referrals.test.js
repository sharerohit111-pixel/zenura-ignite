"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {APPROVED_BROKER_LINKS,ATTRIBUTION_DAYS,sha256,validEvent,createAffiliateRouter}=require("../lib/affiliate-referrals");

test("approved short links are preserved byte-for-byte and no query parameters are added",()=>{
  assert.deepEqual(APPROVED_BROKER_LINKS,{
    upstox:"https://upstox.onelink.me/0H1s/5CAYMN",
    fyers:"https://fyers.onelink.me/cj1P/l3nujhwy",
    angel_one:"https://angel-one.onelink.me/Wjgr/gw4o5lz2"
  });
  for(const url of Object.values(APPROVED_BROKER_LINKS))assert.equal(new URL(url).search,"");
});
test("attribution window is 90 days and token hashes are deterministic SHA-256",()=>{
  assert.equal(ATTRIBUTION_DAYS,90);
  assert.match(sha256("opaque-token"),/^[a-f0-9]{64}$/);
  assert.equal(sha256("opaque-token"),sha256("opaque-token"));
});
test("conversion verification requires provider event, attribution token and evidence timestamps",()=>{
  const event={verified:true,providerEventId:"evt-1",attributionToken:"A".repeat(40),evidenceReference:"partner-export-row-1",providerEventAt:"2026-11-29T00:00:00Z",verifiedAt:"2026-11-29T00:01:00Z"};
  assert.equal(validEvent(event),true);
  assert.equal(validEvent({...event,verified:false}),false);
  assert.equal(validEvent({...event,attributionToken:""}),false);
  assert.equal(validEvent({...event,evidenceReference:""}),false);
});
test("router refuses to start without trusted dependencies",()=>{
  assert.throws(()=>createAffiliateRouter({}),/Express/);
});
test("router mounts only the explicit click, redirect, webhook and report routes",()=>{
  const routes=[];
  const router={post:(p)=>routes.push("POST "+p),get:(p)=>routes.push("GET "+p)};
  const express={Router:()=>router};
  createAffiliateRouter({express,auth:async()=>({user:{id:"u"}}),serviceDb:{},adapters:{}});
  assert.deepEqual(routes,["POST /click","GET /redirect/:broker/:token","POST /webhooks/:broker","GET /report"]);
});

"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {configuredSymbols,sharedFeedReady,createBBSharedFeed}=require("../lib/bb-shared-feed");
const symbol="NSE_EQ|INE000A01000";
const env={BB_MARKET_DATA_ENABLED:"true",BB_PROVIDER_DISTRIBUTION_APPROVED:"true",BB_SHARED_STREAM_ENABLED:"true",BB_PROVIDER_ACCESS_TOKEN:"fixture-only",BB_SHARED_STREAM_SYMBOLS:symbol,MARKET_DATA_RIGHTS_APPROVED:"true",MARKET_DATA_REGULATORY_APPROVED:"true",MARKET_DATA_RIGHTS_REFERENCE:"test fixture",MARKET_DATA_REGULATORY_REFERENCE:"test fixture"};
test("rejects empty, duplicate and invalid symbols",()=>{assert.deepEqual(configuredSymbols(env),[symbol]);for(const value of ["",symbol+","+symbol,"invalid"])assert.deepEqual(configuredSymbols({...env,BB_SHARED_STREAM_SYMBOLS:value}),[])});
test("requires dedicated source credential and approval configuration",()=>{assert.equal(sharedFeedReady(env),true);for(const name of ["BB_MARKET_DATA_ENABLED","BB_PROVIDER_ACCESS_TOKEN","BB_PROVIDER_DISTRIBUTION_APPROVED","MARKET_DATA_RIGHTS_REFERENCE","MARKET_DATA_REGULATORY_REFERENCE"])assert.equal(sharedFeedReady({...env,[name]:""}),false)});
test("no provider request if unconfigured",async()=>{let calls=0;const feed=createBBSharedFeed({env:{},fetchProvider:async()=>{calls++},getFeedResponse:()=>null});assert.equal(await feed.start(),false);assert.equal(calls,0);assert.equal(feed.snapshot(symbol),null)});
test("one connection, valid snapshots only, stale data discarded, shutdown",async()=>{
 let t=1797309000000,calls=0,instances=[];
 class Socket extends EventEmitter{constructor(){super();this.readyState=0;instances.push(this);queueMicrotask(()=>{this.readyState=1;this.emit("open")})}send(_data,done){done()}terminate(){this.readyState=3;this.emit("close")}}
 let frame={currentTs:t,feeds:{[symbol]:{ltpc:{ltt:t,ltp:125.5}}}};
 const type={decode:()=>frame,toObject:x=>x};
 const feed=createBBSharedFeed({env:{...env},now:()=>t,WebSocketImpl:Socket,getFeedResponse:()=>type,fetchProvider:async()=>{calls++;return {ok:true}},readProviderJson:async()=>({data:{authorized_redirect_uri:"wss://feed.upstox.com/market-data-feeder/v3/test?requestId=fixture&code=fixture"}})});
 assert.deepEqual(await Promise.all([feed.start(),feed.start()]),[true,true]);assert.equal(calls,1);
 assert.equal(feed.snapshot(symbol),null);
 instances[0].emit("message",Buffer.from([0]),true);
 assert.equal(feed.snapshot(symbol).price,125.5);
 assert.equal(feed.snapshot("NSE_EQ|OTHER"),null);
 t+=16000;assert.equal(feed.snapshot(symbol),null);
 feed.stop();assert.equal(feed.status().connected,false);
});

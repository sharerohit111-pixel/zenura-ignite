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


test("licensed SSE denies unauthorized and pending regulatory access; emits only fresh quotes",async()=>{
 const {mountLicensedBBMarketRoutes}=require("../lib/bb-licensed-market-routes");
 const routes=new Map(),stamp=1797309000000,key="fixture-service-key-".padEnd(40,"x");
 const conf={...env,BB_MARKET_SERVICE_KEY:key,BB_QUOTES_ENABLED:"true"};
 let startCalls=0,quote={source:"S-TRADE",symbol,price:125.5,tradeTime:stamp,receivedAt:stamp,fresh:true};
 const feed={status:()=>({configured:true,connected:true}),start:async()=>{startCalls++},snapshot:()=>quote};
 mountLicensedBBMarketRoutes({get:(p,h)=>routes.set(p,h)},{env:conf,sharedFeed:feed,now:()=>stamp});
 const request=(auth="Bearer "+key,s=symbol)=>({get:()=>auth,query:{symbol:s}});
 class Response extends EventEmitter{
  constructor(){super();this.code=200;this.headers={};this.chunks=[];}
  set(k,v){this.headers[k]=v;return this;}
  status(n){this.code=n;return this;}
  json(value){this.body=value;return this;}
  flushHeaders(){}
  write(value){this.chunks.push(value);return true;}
  end(){this.writableEnded=true;}
 }
 const stream=routes.get("/bb/v1/stream");
 let r=new Response();stream(request("invalid"),r);assert.equal(r.code,401);
 conf.MARKET_DATA_REGULATORY_APPROVED="false";
 r=new Response();stream(request(),r);assert.equal(r.code,503);assert.equal(startCalls,0);
 r=new Response();await routes.get("/bb/v1/status")(request(),r);assert.equal(r.body.connectionReason,"regulatory_approval_pending");assert.equal(r.body.streaming,false);
 conf.MARKET_DATA_REGULATORY_APPROVED="true";
 r=new Response();stream(request(undefined,"NSE_EQ|OTHER"),r);assert.equal(r.code,400);
 r=new Response();stream(request(),r);assert.equal(r.headers["Content-Type"],"text/event-stream; charset=utf-8");assert.match(r.chunks.join(""),/event: quote/);r.emit("close");
 quote={...quote,tradeTime:stamp-16000};
 r=new Response();stream(request(),r);assert.doesNotMatch(r.chunks.join(""),/event: quote/);r.emit("close");
});

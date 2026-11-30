"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");

test("Short Options MARKET HTTP endpoint rejects unauthenticated requests before any order work",async()=>{
  const env={
    SUPABASE_URL:"https://short-options-http-test.supabase.co",
    SUPABASE_PUBLISHABLE_KEY:"test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY:"test-service-role-key"
  };
  for(const [key,value] of Object.entries(env))if(!process.env[key])process.env[key]=value;
  const {app}=require("../supabase-server");
  const server=app.listen(0,"127.0.0.1");
  try{
    await new Promise((resolve,reject)=>{
      server.once("listening",resolve);
      server.once("error",reject);
    });
    const address=server.address();
    const response=await fetch(`http://127.0.0.1:${address.port}/paper/derivative/short-market-orders`,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        instrument_key:"NSE_FO|TEST",
        lots:1,
        side:"SELL",
        idempotency_key:"11111111-1111-4111-8111-111111111111",
        product:"D"
      })
    });
    assert.equal(response.status,401);
    const body=await response.json();
    assert.equal(body.error,"Sign in required");
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
});


test("Authenticated Short Options MARKET HTTP BUY and SELL idempotent replays return owner-scoped ledger results",async()=>{
  const Module=require("node:module");
  const serverPath=require.resolve("../supabase-server");
  const originalLoad=Module._load;
  const userId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const records=new Map();
  const {makeOrderId,makeOrderFingerprint}=require("../lib/order-idempotency");
  const instrumentKey="NSE_FO|AUTH-TEST";
  for(const [side,key] of [
    ["BUY","22222222-2222-4222-8222-222222222222"],
    ["SELL","33333333-3333-4333-8333-333333333333"]
  ]){
    const quantity=25;
    records.set(key,{
      order_id:makeOrderId(userId,key),
      request_fingerprint:makeOrderFingerprint({instrumentKey,side,quantity,product:"DELIVERY"}),
      instrument_key:instrumentKey,side,lots:1,quantity,trading_symbol:"AUTH-TEST",
      execution_price_paise:1250,gross_paise:31250,charges_paise:25,
      cash_delta_paise:side==="SELL"?31225:-31275,
      margin_added_paise:side==="SELL"?50000:0,margin_released_paise:side==="BUY"?50000:0,
      realized_pnl_paise:side==="BUY"?1000:0,quote_timestamp_ms:Date.now(),
      status:"FILLED"
    });
  }
  const serviceClient={
    auth:{getUser:async token=>token==="valid-test-access-token"
      ?{data:{user:{id:userId,email:"paper-test@example.invalid"}},error:null}
      :{data:{user:null},error:{message:"invalid token"}}}
  };
  const userClient={
    from(table){
      assert.equal(table,"paper_short_option_orders");
      let idempotencyKey=null;
      const query={
        select(){return query;},
        eq(column,value){if(column==="idempotency_key")idempotencyKey=value;return query;},
        maybeSingle:async()=>({data:records.get(idempotencyKey)||null,error:null})
      };
      return query;
    }
  };
  process.env.SUPABASE_URL=process.env.SUPABASE_URL||"https://short-options-http-test.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY=process.env.SUPABASE_PUBLISHABLE_KEY||"test-publishable-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||"test-service-role-key";
  delete require.cache[serverPath];
  Module._load=function(request,parent,isMain){
    if(request==="@supabase/supabase-js")return {createClient:(_url,key)=>key===process.env.SUPABASE_SERVICE_ROLE_KEY?serviceClient:userClient};
    // This test covers authenticated HTTP replay only; keep background workers inert
    // so worker startup dependencies cannot mask the route behavior under test.
    if(parent?.filename===serverPath){
      const inertWorker=()=>async()=>({locked:true,scanned:0,filled:0});
      if(request==="./lib/paper-intraday-limit-worker")return {createPaperIntradayLimitWorker:inertWorker};
      if(request==="./lib/paper-protective-worker")return {createPaperProtectiveWorker:inertWorker};
      if(request==="./lib/paper-futures-limit-worker")return {createPaperFuturesLimitWorker:inertWorker,isVerifiedSessionOpen:()=>false};
      if(request==="./lib/paper-option-limit-worker")return {createPaperOptionLimitWorker:inertWorker};
    }
    return originalLoad.call(this,request,parent,isMain);
  };
  let server;
  try{
    const {app}=require("../supabase-server");
    server=app.listen(0,"127.0.0.1");
    await new Promise((resolve,reject)=>{
      server.once("listening",resolve);
      server.once("error",reject);
    });
    const address=server.address();
    for(const [side,key] of [
      ["BUY","22222222-2222-4222-8222-222222222222"],
      ["SELL","33333333-3333-4333-8333-333333333333"]
    ]){
      const response=await fetch(`http://127.0.0.1:${address.port}/paper/derivative/short-market-orders`,{
        method:"POST",
        headers:{Authorization:"Bearer valid-test-access-token","Content-Type":"application/json"},
        body:JSON.stringify({instrument_key:instrumentKey,lots:1,side,idempotency_key:key,product:"D"})
      });
      assert.equal(response.status,200);
      assert.equal(response.headers.get("cache-control"),"private, no-store");
      const body=await response.json();
      assert.equal(body.side,side);
      assert.equal(body.idempotentReplay,true);
      assert.equal(body.simulationOnly,true);
      assert.equal(body.status,"FILLED");
    }
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    Module._load=originalLoad;
    delete require.cache[serverPath];
  }
});

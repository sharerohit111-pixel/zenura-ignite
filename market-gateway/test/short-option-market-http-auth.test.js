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


test("Fresh authenticated Short Options MARKET BUY and SELL HTTP requests use server quote, margin and atomic paper settlement",async()=>{
  const Module=require("node:module");
  const serverPath=require.resolve("../supabase-server");
  const originalLoad=Module._load;
  const userId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const instrumentKey="NSE_FO|FRESH-HTTP-TEST";
  const calls={provider:[],rpc:[]};
  const instrument={
    instrument_key:instrumentKey,segment:"NSE_FO",instrument_type:"CE",
    exchange:"NSE",trading_symbol:"FRESH-HTTP-TEST",lot_size:25,
    tick_size:5,expiry:"2099-12-31",strike_price:25000
  };
  const quoteTimestamp=Date.now()-1000;
  const userDb={
    from(table){
      let key=null;
      const query={
        select(){return query;},
        eq(column,value){if(column==="idempotency_key")key=value;return query;},
        maybeSingle:async()=>{
          if(table==="paper_short_option_orders")return {data:null,error:null};
          if(table==="paper_accounts")return {data:{cash_paise:100000000,reserved_cash_paise:0,reserved_margin_paise:0},error:null};
          throw new Error("Unexpected user-scoped table: "+table);
        }
      };
      return query;
    }
  };
  const serviceDb={
    rpc:async(name,args)=>{
      calls.rpc.push({name,args});
      if(name==="consume_paper_margin_preview_slot")return {data:true,error:null};
      if(name==="execute_paper_short_option_market_order"){
        return {data:{
          order:{
            order_id:args.p_order_id,status:"FILLED",gross_paise:args.p_execution_price_paise*25,
            charges_paise:123,cash_delta_paise:args.p_side==="SELL"?args.p_execution_price_paise*25-123:-(args.p_execution_price_paise*25+123),
            margin_added_paise:args.p_side==="SELL"?args.p_open_margin_paise:0,
            margin_released_paise:args.p_side==="BUY"?50000:0,realized_pnl_paise:args.p_side==="BUY"?777:0
          },
          cash_paise:100000000,reserved_margin_paise:args.p_side==="SELL"?50000:0,
          order_realized_pnl_paise:args.p_side==="BUY"?777:0,idempotent_replay:false
        },error:null};
      }
      throw new Error("Unexpected RPC: "+name);
    }
  };
  const runtime={
    serviceDb,
    authenticateRequest:async()=>({id:userId,email:"fresh-paper-test@example.invalid"}),
    createUserClient:()=>userDb
  };
  const jsonResponse=payload=>({ok:true,status:200,payload,json:async()=>payload});
  const fetchProviderWithTimeout=async(_fetch,url,options)=>{
    calls.provider.push({url,options});
    if(url.includes("complete.json.gz"))return {ok:true,status:200};
    if(url.includes("/v3/market-quote/quotes?"))
      return jsonResponse({data:{quote:{instrument_token:instrumentKey,last_price:12.5,last_trade_time:quoteTimestamp}}});
    if(url.includes("/v2/charges/margin"))
      return jsonResponse({status:"success",data:{required_margin:500}});
    throw new Error("Unexpected provider URL: "+url);
  };
  const stubs={
    "./lib/supabase-runtime":{
      createSupabaseRuntime:()=>runtime,
      readBearerToken:()=> "valid-fresh-test-token"
    },
    "./lib/instrument-master-download":{downloadInstrumentMaster:async()=>[instrument]},
    "./lib/exchange-session-calendar":{loadVerifiedExchangeSession:async()=>({verified:true}),marketDateString:()=> "2099-01-01"},
    "./lib/upstox-user-connection":{readUserUpstoxConnection:async()=>({data:{
      status:"connected",token_ciphertext:{v:1},token_expires_at:"2099-12-31T23:59:59.000Z"
    },error:null})},
    "./lib/upstox-token-crypto":{decryptUpstoxToken:()=>"mock-user-upstox-token",encryptUpstoxToken:()=>({})},
    "./lib/upstox-token-validity":{isUpstoxAccessTokenUsable:()=>true},
    "./lib/provider-fetch":{fetchProviderWithTimeout},
    "./lib/provider-json":{readProviderJson:async response=>response.payload},
    "./lib/paper-intraday-limit-worker":{createPaperIntradayLimitWorker:()=>async()=>({locked:true,scanned:0,filled:0})},
    "./lib/paper-protective-worker":{createPaperProtectiveWorker:()=>async()=>({locked:true,scanned:0,filled:0})},
    "./lib/paper-futures-limit-worker":{
      createPaperFuturesLimitWorker:()=>async()=>({locked:true,scanned:0,filled:0}),
      isVerifiedSessionOpen:()=>true
    },
    "./lib/paper-option-limit-worker":{createPaperOptionLimitWorker:()=>async()=>({locked:true,scanned:0,filled:0})}
  };
  for(const [key,value] of Object.entries({
    SUPABASE_URL:"https://short-options-fresh-http-test.supabase.co",
    SUPABASE_PUBLISHABLE_KEY:"test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY:"test-service-role-key"
  }))process.env[key]=value;
  delete require.cache[serverPath];
  Module._load=function(request,parent,isMain){
    if(parent?.filename===serverPath&&stubs[request])return stubs[request];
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
      ["SELL","44444444-4444-4444-8444-444444444444"],
      ["BUY","55555555-5555-4555-8555-555555555555"]
    ]){
      const response=await fetch(`http://127.0.0.1:${address.port}/paper/derivative/short-market-orders`,{
        method:"POST",
        headers:{Authorization:"Bearer valid-fresh-test-token","Content-Type":"application/json"},
        body:JSON.stringify({instrument_key:instrumentKey,lots:1,side,idempotency_key:key,product:"D"})
      });
      assert.equal(response.status,201);
      assert.equal(response.headers.get("cache-control"),"private, no-store");
      const body=await response.json();
      assert.equal(body.side,side);
      assert.equal(body.quantity,25);
      assert.equal(body.executionPricePaise,1250);
      assert.equal(body.simulationOnly,true);
      assert.equal(body.idempotentReplay,false);
      assert.equal(body.status,"FILLED");
    }
    const settlements=calls.rpc.filter(call=>call.name==="execute_paper_short_option_market_order");
    assert.equal(settlements.length,2);
    assert.deepEqual(settlements.map(call=>call.args.p_side),["SELL","BUY"]);
    assert.ok(settlements.every(call=>call.args.p_execution_price_paise===1250));
    assert.ok(settlements.every(call=>call.args.p_product==="D"),"selected Delivery product must reach the atomic ledger RPC");
    assert.equal(settlements[0].args.p_open_margin_paise,50000);
    assert.equal(settlements[1].args.p_open_margin_paise,0);
    assert.equal(calls.provider.filter(call=>call.url.includes("/v2/charges/margin")).length,1,
      "only SELL-to-open should request Upstox opening margin");
    assert.ok(calls.provider.every(call=>!call.url.includes("/v2/order")),
      "paper settlement must not submit a real broker order");
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    Module._load=originalLoad;
    delete require.cache[serverPath];
  }
});

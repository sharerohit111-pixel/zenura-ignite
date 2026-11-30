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

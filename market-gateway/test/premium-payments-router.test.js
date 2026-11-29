"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const express=require("express");
const {once}=require("node:events");
const {createPremiumPaymentsRouter}=require("../lib/premium-payments");

const KEY_SECRET="razorpay-test-key-secret-for-route-tests";
const WEBHOOK_SECRET="razorpay-test-webhook-secret-for-route-tests";
const TEST_ENV={
  PREMIUM_PAYMENTS_ENABLED:"true",
  PAYMENT_MODE:"test",
  RAZORPAY_KEY_ID:"rzp_test_route_suite",
  RAZORPAY_KEY_SECRET:KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET:WEBHOOK_SECRET
};
const hmac=(value,secret)=>crypto.createHmac("sha256",secret).update(value).digest("hex");

async function startGateway({env=TEST_ENV,rpc=async()=>({data:true,error:null}),fetchProvider=async()=>({ok:true,json:async()=>({id:"order_route123",amount:9900,currency:"INR"})}),auth=async()=>({user:{id:"a8b6c2f0-1e2d-4f30-9a10-000000000329"}})}={}){
  const app=express();
  app.use(express.json({limit:"32kb",verify:(req,_res,buf)=>{req.rawBody=Buffer.from(buf);}}));
  app.use("/premium",createPremiumPaymentsRouter({auth,serviceDb:{rpc},fetchProvider,env}));
  const server=app.listen(0);
  await once(server,"listening");
  const base="http://127.0.0.1:"+server.address().port;
  return {server,base,close:()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}

test("Premium plans route publishes only the four fixed one-time INR plans",async()=>{
  const gateway=await startGateway();
  try{
    const response=await fetch(gateway.base+"/premium/plans");
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.mode,"one_time");
    assert.deepEqual(body.plans.map(p=>[p.key,p.pricePaise,p.durationDays]),[
      ["month_1",9900,30],["month_3",19900,90],["month_6",39900,180],["year_1",79900,365]
    ]);
  }finally{await gateway.close();}
});

test("order creation fails closed unless Razorpay TEST configuration is explicit",async()=>{
  let providerCalls=0;
  const gateway=await startGateway({env:{...TEST_ENV,PREMIUM_PAYMENTS_ENABLED:"false"},fetchProvider:async()=>{providerCalls++;throw new Error("must not call provider");}});
  try{
    const response=await fetch(gateway.base+"/premium/orders",{method:"POST",headers:{"content-type":"application/json","Idempotency-Key":"route-test-idempotency-01"},body:JSON.stringify({planKey:"month_1"})});
    const body=await response.json();
    assert.equal(response.status,503);
    assert.equal(body.code,"test_gateway_not_configured");
    assert.equal(providerCalls,0);
  }finally{await gateway.close();}
});

test("order creation sends fixed server-side amount and attaches returned TEST provider order",async()=>{
  const calls=[];
  const gateway=await startGateway({
    rpc:async(name,args)=>{calls.push({name,args});if(name==="create_premium_payment_order")return {data:{order:{id:"a8b6c2f0-1e2d-4f30-9a10-000000000336",plan_key:"month_1",amount_paise:9900,provider_order_id:null},creationClaimed:true},error:null};return {data:true,error:null};},
    fetchProvider:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({id:"order_route123",amount:9900,currency:"INR"})};}
  });
  try{
    const response=await fetch(gateway.base+"/premium/orders",{method:"POST",headers:{"content-type":"application/json","Idempotency-Key":"route-test-idempotency-02"},body:JSON.stringify({planKey:"month_1",amount:1})});
    const body=await response.json();
    assert.equal(response.status,201);
    assert.equal(body.providerOrderId,"order_route123");
    assert.equal(body.amount,9900);
    assert.equal(body.testMode,true);
    const providerCall=calls.find(c=>c.url);
    assert.equal(providerCall.url,"https://api.razorpay.com/v1/orders");
    assert.deepEqual(JSON.parse(providerCall.options.body),{
      amount:9900,currency:"INR",receipt:"a8b6c2f0-1e2d-4f30-9a10-000000000336",
      notes:{premium_order_id:"a8b6c2f0-1e2d-4f30-9a10-000000000336",plan_key:"month_1",environment:"test"}
    });
    assert.equal(calls.at(-1).name,"attach_premium_payment_provider_order");
  }finally{await gateway.close();}
});

test("checkout signature verification records evidence but leaves entitlement pending webhook",async()=>{
  let rpcCall;
  const gateway=await startGateway({rpc:async(name,args)=>{rpcCall={name,args};return {data:true,error:null};}});
  try{
    const signature=hmac("order_route123|pay_route123",KEY_SECRET);
    const response=await fetch(gateway.base+"/premium/verify",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
      orderId:"a8b6c2f0-1e2d-4f30-9a10-000000000336",razorpay_order_id:"order_route123",razorpay_payment_id:"pay_route123",razorpay_signature:signature
    })});
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.verified,true);
    assert.equal(body.entitlement,"pending_webhook_confirmation");
    assert.equal(rpcCall.name,"record_premium_checkout_signature");
    assert.equal(rpcCall.args.p_provider_payment_id,"pay_route123");
  }finally{await gateway.close();}
});

test("webhook validates HMAC over exact raw body before processing captured payment",async()=>{
  let authCalls=0;
  let rpcCall;
  const gateway=await startGateway({
    auth:async()=>{authCalls++;return {user:{id:"unused"}};},
    rpc:async(name,args)=>{rpcCall={name,args};return {data:{duplicate:false,status:"paid"},error:null};}
  });
  try{
    const raw=Buffer.from(JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:"pay_route123",order_id:"order_route123",amount:9900,currency:"INR"}}}}));
    const response=await fetch(gateway.base+"/premium/webhook",{method:"POST",headers:{
      "content-type":"application/json","x-razorpay-event-id":"evt_route123","x-razorpay-signature":hmac(raw,WEBHOOK_SECRET)
    },body:raw});
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.received,true);
    assert.equal(body.status,"paid");
    assert.equal(rpcCall.name,"process_premium_payment_event");
    assert.equal(rpcCall.args.p_event_id,"evt_route123");
    assert.equal(rpcCall.args.p_provider_payment_id,"pay_route123");
    assert.equal(authCalls,0);
  }finally{await gateway.close();}
});

test("webhook rejects forged signature without calling payment RPC",async()=>{
  let rpcCalls=0;
  const gateway=await startGateway({rpc:async()=>{rpcCalls++;return {data:true,error:null};}});
  try{
    const raw=Buffer.from(JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:"pay_bad",order_id:"order_bad",amount:9900,currency:"INR"}}}}));
    const response=await fetch(gateway.base+"/premium/webhook",{method:"POST",headers:{
      "content-type":"application/json","x-razorpay-event-id":"evt_forged","x-razorpay-signature":"0".repeat(64)
    },body:raw});
    const body=await response.json();
    assert.equal(response.status,401);
    assert.equal(body.code,"invalid_webhook_signature");
    assert.equal(rpcCalls,0);
  }finally{await gateway.close();}
});

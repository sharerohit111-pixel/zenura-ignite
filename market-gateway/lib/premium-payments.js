"use strict";

const express=require("express");
const crypto=require("node:crypto");
const {PREMIUM_PLANS,normalizePlanKey,verifyRazorpayWebhookSignature,verifyCheckoutSignature,isRazorpayTestMode,normalizeWebhookEvent}=require("./premium-payment-policy");

function createPremiumPaymentsRouter({auth,serviceDb,fetchProvider,env=process.env}){
  const router=express.Router();
  const keyId=env.RAZORPAY_KEY_ID||"";
  const keySecret=env.RAZORPAY_KEY_SECRET||"";
  const webhookSecret=env.RAZORPAY_WEBHOOK_SECRET||"";
  const paymentsEnabled=env.PREMIUM_PAYMENTS_ENABLED==="true";
  const testMode=isRazorpayTestMode({keyId,keySecret,webhookSecret,mode:env.PAYMENT_MODE});

  function requireTestGateway(res){
    if(!paymentsEnabled||!testMode){
      res.status(503).json({error:"Premium checkout is not enabled. Only explicitly configured Razorpay test mode is supported.",code:"test_gateway_not_configured"});
      return false;
    }
    return true;
  }
  function rpcError(error,message){
    const e=new Error(message);e.status=503;e.cause=error;return e;
  }
  function asObject(data){
    if(Array.isArray(data))return data[0]||null;
    return data&&typeof data==="object"?data:null;
  }

  router.get("/plans",(_req,res)=>{
    res.set("Cache-Control","public, max-age=300");
    res.json({currency:"INR",mode:"one_time",plans:Object.entries(PREMIUM_PLANS).map(([key,p])=>({key,durationDays:p.durationDays,pricePaise:p.pricePaise,priceRupees:p.pricePaise/100}))});
  });

  router.get("/subscription",async(req,res)=>{
    try{
      const {user}=await auth(req);
      const {data,error}=await serviceDb.rpc("get_premium_payment_history",{p_user_id:user.id});
      if(error)throw rpcError(error,"Subscription history is temporarily unavailable.");
      res.set("Cache-Control","private, no-store");
      res.json(asObject(data)||{orders:[],entitlements:[]});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"Subscription history could not be loaded."});}
  });

  router.post("/orders",async(req,res)=>{
    try{
      const {user}=await auth(req);
      if(!requireTestGateway(res))return;
      const planKey=normalizePlanKey(req.body?.planKey);
      const idempotencyKey=String(req.get("Idempotency-Key")||req.body?.idempotencyKey||"");
      if(!planKey)return res.status(400).json({error:"Choose a valid Premium plan.",code:"invalid_plan"});
      if(!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey))return res.status(400).json({error:"A valid idempotency key is required.",code:"invalid_idempotency_key"});
      const plan=PREMIUM_PLANS[planKey];
      const {data,error}=await serviceDb.rpc("create_premium_payment_order",{p_user_id:user.id,p_plan_key:planKey,p_idempotency_key:idempotencyKey});
      if(error)throw rpcError(error,"A secure payment order could not be reserved.");
      const reservation=asObject(data);
      const local=reservation?.order||reservation;
      if(!local?.id||local.plan_key!==planKey||Number(local.amount_paise)!==plan.pricePaise)throw rpcError(null,"The payment order reservation could not be verified.");
      if(local.provider_order_id){
        return res.json({orderId:local.id,providerOrderId:local.provider_order_id,amount:plan.pricePaise,currency:"INR",keyId,testMode:true,reused:true});
      }
      if(reservation?.creationClaimed!==true)return res.status(409).json({error:"This order is already being prepared. Retry shortly or refresh subscription history.",code:"order_creation_in_progress"});
      const providerResponse=await fetchProvider("https://api.razorpay.com/v1/orders",{
        method:"POST",
        headers:{Authorization:"Basic "+Buffer.from(keyId+":"+keySecret).toString("base64"),"Content-Type":"application/json",Accept:"application/json"},
        body:JSON.stringify({amount:plan.pricePaise,currency:"INR",receipt:String(local.id).slice(0,40),notes:{premium_order_id:local.id,plan_key:planKey,environment:"test"}})
      });
      const provider=await providerResponse.json().catch(()=>null);
      if(!providerResponse.ok||!provider?.id||Number(provider.amount)!==plan.pricePaise||provider.currency!=="INR"){
        await serviceDb.rpc("fail_premium_payment_order",{p_order_id:local.id,p_user_id:user.id,p_failure_code:"provider_order_creation_failed"});
        return res.status(502).json({error:"The test payment provider did not create a valid order.",code:"provider_order_failed"});
      }
      const payloadHash=crypto.createHash("sha256").update(JSON.stringify(provider)).digest("hex");
      const {data:attached,error:attachError}=await serviceDb.rpc("attach_premium_payment_provider_order",{
        p_order_id:local.id,p_user_id:user.id,p_provider_order_id:provider.id,p_provider_payload_hash:payloadHash
      });
      if(attachError||attached!==true)throw rpcError(attachError,"The provider order could not be safely attached.");
      res.set("Cache-Control","no-store");
      res.status(201).json({orderId:local.id,providerOrderId:provider.id,amount:plan.pricePaise,currency:"INR",keyId,testMode:true,reused:false});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"A test payment order could not be created."});}
  });

  router.post("/verify",async(req,res)=>{
    try{
      const {user}=await auth(req);
      if(!requireTestGateway(res))return;
      const orderId=String(req.body?.orderId||"");
      const providerOrderId=String(req.body?.razorpay_order_id||"");
      const paymentId=String(req.body?.razorpay_payment_id||"");
      const signature=String(req.body?.razorpay_signature||"");
      if(!/^[0-9a-f-]{36}$/i.test(orderId)||!providerOrderId||!paymentId||!verifyCheckoutSignature({orderId:providerOrderId,paymentId,signature,keySecret}))
        return res.status(400).json({error:"Checkout signature validation failed.",code:"invalid_checkout_signature"});
      const {data,error}=await serviceDb.rpc("record_premium_checkout_signature",{p_order_id:orderId,p_user_id:user.id,p_provider_order_id:providerOrderId,p_provider_payment_id:paymentId});
      if(error||data!==true)throw rpcError(error,"Checkout verification could not be recorded.");
      res.set("Cache-Control","no-store").json({verified:true,entitlement:"pending_webhook_confirmation"});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"Checkout verification failed."});}
  });

  router.post("/cancel",async(req,res)=>{
    try{
      const {user}=await auth(req);
      const orderId=String(req.body?.orderId||"");
      if(!/^[0-9a-f-]{36}$/i.test(orderId))return res.status(400).json({error:"A valid order ID is required."});
      const {data,error}=await serviceDb.rpc("cancel_premium_payment_order",{p_order_id:orderId,p_user_id:user.id});
      if(error)throw rpcError(error,"The payment order could not be cancelled.");
      res.set("Cache-Control","no-store").json({cancelled:data===true});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"The payment order could not be cancelled."});}
  });

  router.post("/webhook",async(req,res)=>{
    if(!paymentsEnabled||!testMode)return res.status(503).json({error:"Only Razorpay TEST-mode webhooks are accepted by this staged gateway.",code:"test_gateway_not_configured"});
    const eventId=String(req.get("x-razorpay-event-id")||"");
    const signature=String(req.get("x-razorpay-signature")||"");
    if(!webhookSecret||!eventId||eventId.length>200||!Buffer.isBuffer(req.rawBody)
      ||!verifyRazorpayWebhookSignature({rawBody:req.rawBody,signature,webhookSecret})){
      return res.status(401).json({error:"Webhook signature validation failed.",code:"invalid_webhook_signature"});
    }
    try{
      const event=normalizeWebhookEvent(req.body);
      if(!event)return res.status(202).json({accepted:false,ignored:true});
      const payloadHash=crypto.createHash("sha256").update(req.rawBody).digest("hex");
      const {data,error}=await serviceDb.rpc("process_premium_payment_event",{
        p_event_id:eventId,p_event_type:event.type,p_provider_order_id:event.providerOrderId,
        p_provider_payment_id:event.providerPaymentId,p_amount_paise:event.amountPaise,
        p_currency:event.currency,p_payload_hash:payloadHash,p_received_at:new Date().toISOString()
      });
      if(error)throw rpcError(error,"The verified payment event could not be processed.");
      const result=asObject(data)||{};
      res.set("Cache-Control","no-store").json({received:true,duplicate:result.duplicate===true,status:result.status||"processed"});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"The verified payment event could not be processed."});}
  });

  return router;
}
module.exports={createPremiumPaymentsRouter};

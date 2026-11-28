"use strict";
const crypto=require("node:crypto");
const PREMIUM_PLANS=Object.freeze({
  month_1:Object.freeze({durationDays:30,pricePaise:9900}),
  month_3:Object.freeze({durationDays:90,pricePaise:19900}),
  month_6:Object.freeze({durationDays:180,pricePaise:39900}),
  year_1:Object.freeze({durationDays:365,pricePaise:79900})
});
function normalizePlanKey(value){return typeof value==="string"&&Object.prototype.hasOwnProperty.call(PREMIUM_PLANS,value)?value:null;}
function safeHexEqual(expected,provided){
  if(typeof provided!=="string"||!/^[a-f0-9]{64}$/i.test(provided))return false;
  const a=Buffer.from(expected,"hex"),b=Buffer.from(provided,"hex");
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function verifyRazorpayWebhookSignature({rawBody,signature,webhookSecret}={}){
  if(!Buffer.isBuffer(rawBody)||!rawBody.length||typeof webhookSecret!=="string"||!webhookSecret)return false;
  const expected=crypto.createHmac("sha256",webhookSecret).update(rawBody).digest("hex");
  return safeHexEqual(expected,signature);
}
function verifyCheckoutSignature({orderId,paymentId,signature,keySecret}={}){
  if(typeof orderId!=="string"||!orderId||typeof paymentId!=="string"||!paymentId||typeof keySecret!=="string"||!keySecret)return false;
  const expected=crypto.createHmac("sha256",keySecret).update(orderId+"|"+paymentId).digest("hex");
  return safeHexEqual(expected,signature);
}
function isRazorpayTestMode({keyId,keySecret,webhookSecret,mode}={}){
  return mode==="test"&&typeof keyId==="string"&&keyId.startsWith("rzp_test_")
    &&typeof keySecret==="string"&&keySecret.length>=16
    &&typeof webhookSecret==="string"&&webhookSecret.length>=16;
}
function normalizeWebhookEvent(payload){
  if(!payload||typeof payload!=="object"||typeof payload.event!=="string")return null;
  const entity=payload.payload?.payment?.entity||payload.payload?.refund?.entity;
  if(!entity||typeof entity!=="object")return null;
  const supported=new Set(["payment.captured","payment.failed","refund.processed"]);
  if(!supported.has(payload.event))return null;
  const refund=payload.event==="refund.processed";
  return Object.freeze({
    type:payload.event,
    providerOrderId:typeof entity.order_id==="string"?entity.order_id:null,
    providerPaymentId:typeof entity.payment_id==="string"?entity.payment_id:(typeof entity.id==="string"&&refund?entity.id:null),
    amountPaise:Number.isSafeInteger(entity.amount)&&entity.amount>=0?entity.amount:null,
    currency:typeof entity.currency==="string"?entity.currency:null
  });
}
module.exports={PREMIUM_PLANS,normalizePlanKey,verifyRazorpayWebhookSignature,verifyCheckoutSignature,isRazorpayTestMode,normalizeWebhookEvent};

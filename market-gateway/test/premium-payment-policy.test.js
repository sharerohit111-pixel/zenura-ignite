"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {PREMIUM_PLANS,normalizePlanKey,verifyRazorpayWebhookSignature,verifyCheckoutSignature,isRazorpayTestMode,normalizeWebhookEvent}=require("../lib/premium-payment-policy");
const secret="test-secret-with-at-least-32-characters";
const hmac=(message,key=secret)=>crypto.createHmac("sha256",key).update(message).digest("hex");

test("approved one-time Premium plan catalogue uses exact INR prices and durations",()=>{
  assert.deepEqual(PREMIUM_PLANS,{month_1:{durationDays:30,pricePaise:9900},month_3:{durationDays:90,pricePaise:19900},month_6:{durationDays:180,pricePaise:39900},year_1:{durationDays:365,pricePaise:79900}});
});
test("unknown plan keys are rejected",()=>{assert.equal(normalizePlanKey("month_1"),"month_1");assert.equal(normalizePlanKey("admin"),null);assert.equal(normalizePlanKey("__proto__"),null);});
test("webhook signature verifies exact raw bytes",()=>{
  const raw=Buffer.from('{"event":"payment.captured"}');
  assert.equal(verifyRazorpayWebhookSignature({rawBody:raw,signature:hmac(raw),webhookSecret:secret}),true);
  assert.equal(verifyRazorpayWebhookSignature({rawBody:Buffer.from(raw.toString()+" "),signature:hmac(raw),webhookSecret:secret}),false);
});
test("webhook signature rejects missing, malformed and wrong signatures",()=>{
  const raw=Buffer.from("payload");
  assert.equal(verifyRazorpayWebhookSignature({rawBody:raw,signature:"bad",webhookSecret:secret}),false);
  assert.equal(verifyRazorpayWebhookSignature({rawBody:raw,signature:hmac(raw),webhookSecret:""}),false);
});
test("checkout signature validates provider order and payment pair",()=>{
  const signature=hmac("order_123|pay_123");
  assert.equal(verifyCheckoutSignature({orderId:"order_123",paymentId:"pay_123",signature,keySecret:secret}),true);
  assert.equal(verifyCheckoutSignature({orderId:"order_123",paymentId:"pay_other",signature,keySecret:secret}),false);
});
test("live Razorpay keys and live mode are rejected",()=>{
  assert.equal(isRazorpayTestMode({keyId:"rzp_live_abc",keySecret:secret,webhookSecret:secret,mode:"live"}),false);
  assert.equal(isRazorpayTestMode({keyId:"rzp_test_abc",keySecret:secret,webhookSecret:secret,mode:"live"}),false);
  assert.equal(isRazorpayTestMode({keyId:"rzp_test_abc",keySecret:secret,webhookSecret:secret,mode:"test"}),true);
});
test("captured payment webhook normalizes trusted payment fields",()=>{
  const event=normalizeWebhookEvent({event:"payment.captured",payload:{payment:{entity:{id:"pay_1",order_id:"order_1",amount:9900,currency:"INR"}}}});
  assert.deepEqual(event,{type:"payment.captured",providerOrderId:"order_1",providerPaymentId:"pay_1",amountPaise:9900,currency:"INR"});
});
test("unsupported and malformed webhook events are ignored",()=>{
  assert.equal(normalizeWebhookEvent({event:"payment.authorized",payload:{payment:{entity:{}}}}),null);
  assert.equal(normalizeWebhookEvent({event:"payment.captured",payload:{}}),null);
});
test("refund webhook uses payment reference and exact integer amount",()=>{
  const event=normalizeWebhookEvent({event:"refund.processed",payload:{refund:{entity:{id:"rf_1",payment_id:"pay_1",amount:9900,currency:"INR"}}}});
  assert.equal(event.providerPaymentId,"pay_1");assert.equal(event.amountPaise,9900);
});

"use strict";

const crypto=require("node:crypto");

const APPROVED_BROKER_LINKS=Object.freeze({
  upstox:"https://upstox.onelink.me/0H1s/5CAYMN",
  fyers:"https://fyers.onelink.me/cj1P/l3nujhwy",
  angel_one:"https://angel-one.onelink.me/Wjgr/gw4o5lz2"
});
const ATTRIBUTION_DAYS=90;
const DAY_MS=86400000;

function httpError(message,status,code){return Object.assign(new Error(message),{status,code});}
function sha256(value){return crypto.createHash("sha256").update(value).digest("hex");}
function safeBroker(value){return Object.prototype.hasOwnProperty.call(APPROVED_BROKER_LINKS,value)?value:null;}
function createReferralToken(){return crypto.randomBytes(32).toString("base64url");}
function conversionStatus(event){
  if(event&&["pending","verified","rejected"].includes(event.status))return event.status;
  return event&&event.verified===true?"verified":null;
}
function validEvent(event){
  const status=conversionStatus(event);
  const authenticated=status==="verified"?event?.verified===true:event?.providerAuthenticated===true;
  return !!event&&!!status&&authenticated
    &&typeof event.providerEventId==="string"&&event.providerEventId.length>0&&event.providerEventId.length<=200
    &&typeof event.attributionToken==="string"&&/^[A-Za-z0-9_-]{32,128}$/.test(event.attributionToken)
    &&typeof event.evidenceReference==="string"&&event.evidenceReference.trim().length>0&&event.evidenceReference.length<=240
    &&Number.isFinite(Date.parse(event.providerEventAt))
    &&(status!=="verified"||Number.isFinite(Date.parse(event.verifiedAt)));
}
function createAffiliateRouter({express,auth,serviceDb,adapters={},now=()=>Date.now(),tokenFactory=createReferralToken}={}){
  if(!express||typeof express.Router!=="function"||typeof auth!=="function"||!serviceDb)
    throw new TypeError("Express, authenticated user resolver and service database are required.");
  const router=express.Router();
  router.post("/click",async(req,res)=>{
    try{
      const {user}=await auth(req),broker=safeBroker(req.body?.broker);
      if(!broker)return res.status(400).json({error:"Unsupported broker."});
      const token=tokenFactory(),clickedAt=new Date(now()),expiresAt=new Date(clickedAt.getTime()+ATTRIBUTION_DAYS*DAY_MS);
      const {data,error}=await serviceDb.from("affiliate_clicks").insert({
        user_id:user.id,broker_name:broker,campaign_key:"demat-account-opening",
        click_token_hash:sha256(token),clicked_at:clickedAt.toISOString(),
        attribution_expires_at:expiresAt.toISOString()
      }).select("id,broker_name,clicked_at,attribution_expires_at").single();
      if(error)throw httpError("Referral click could not be recorded.",503,"affiliate_storage_unavailable");
      res.set("Cache-Control","private, no-store");
      res.status(201).json({clickId:data.id,broker:data.broker_name,token,
        redirectUrl:"/affiliate/redirect/"+broker+"/"+encodeURIComponent(token),
        clickedAt:data.clicked_at,attributionExpiresAt:data.attribution_expires_at});
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:"Referral click could not be recorded.",code:error.code||"affiliate_error"});}
  });
  router.get("/redirect/:broker/:token",async(req,res)=>{
    const broker=safeBroker(req.params.broker),token=req.params.token;
    if(!broker||typeof token!=="string"||!/^[A-Za-z0-9_-]{32,128}$/.test(token))
      return res.status(404).json({error:"Referral link is invalid or expired."});
    try{
      const {data,error}=await serviceDb.from("affiliate_clicks").select("id,broker_name,attribution_expires_at")
        .eq("broker_name",broker).eq("click_token_hash",sha256(token)).maybeSingle();
      if(error)throw error;
      if(!data||Date.parse(data.attribution_expires_at)<=now())
        return res.status(410).json({error:"Referral link is invalid or expired."});
      res.set("Cache-Control","no-store");
      res.set("Referrer-Policy","no-referrer");
      res.set("X-Robots-Tag","noindex, nofollow");
      return res.redirect(302,APPROVED_BROKER_LINKS[broker]);
    }catch{return res.status(503).json({error:"Referral redirect is temporarily unavailable."});}
  });
  router.post("/webhooks/:broker",async(req,res)=>{
    const broker=safeBroker(req.params.broker),adapter=broker&&adapters[broker];
    if(!adapter||typeof adapter.verifyWebhook!=="function")
      return res.status(503).json({error:"Verified conversion integration is not configured for this broker.",code:"broker_verification_unavailable"});
    try{
      const event=await adapter.verifyWebhook(req);
      if(!validEvent(event))return res.status(422).json({error:"Broker event did not contain provider-authenticated attribution evidence."});
      const status=conversionStatus(event);
      const common={
        p_broker_name:broker,p_provider_event_id:event.providerEventId,
        p_click_token_hash:sha256(event.attributionToken),
        p_evidence_reference:event.evidenceReference.trim(),
        p_provider_event_at:new Date(event.providerEventAt).toISOString()
      };
      const rpcName=status==="verified"?"record_verified_affiliate_conversion":
        status==="pending"?"record_pending_affiliate_conversion":"record_rejected_affiliate_conversion";
      const rpcArgs=status==="verified"?{...common,p_verified_at:new Date(event.verifiedAt).toISOString()}:common;
      const result=await serviceDb.rpc(rpcName,rpcArgs);
      if(result.error)throw result.error;
      res.set("Cache-Control","no-store");
      return res.status(200).json({accepted:true,status,result:result.data});
    }catch(error){return res.status(error.status||503).json({error:error.status?error.message:"Broker conversion could not be verified.",code:error.code||"conversion_verification_failed"});}
  });
  router.get("/report",async(req,res)=>{
    try{
      const {user}=await auth(req);
      const [clicks,events,rewards,verifiedEvents,pendingEvents,rejectedEvents]=await Promise.all([
        serviceDb.from("affiliate_clicks").select("id,broker_name,clicked_at,attribution_expires_at",{count:"exact"}).eq("user_id",user.id).order("clicked_at",{ascending:false}).limit(500),
        serviceDb.from("affiliate_conversion_events").select("id,broker_name,conversion_status,provider_event_at,verified_at,evidence_reference,created_at",{count:"exact"}).eq("user_id",user.id).order("created_at",{ascending:false}).limit(500),
        serviceDb.from("premium_entitlements").select("source_reference,status,starts_at,ends_at",{count:"exact"}).eq("user_id",user.id).eq("source","affiliate_conversion").order("created_at",{ascending:false}).limit(500),
        serviceDb.from("affiliate_conversion_events").select("id",{count:"exact",head:true}).eq("user_id",user.id).eq("conversion_status","verified"),
        serviceDb.from("affiliate_conversion_events").select("id",{count:"exact",head:true}).eq("user_id",user.id).eq("conversion_status","pending"),
        serviceDb.from("affiliate_conversion_events").select("id",{count:"exact",head:true}).eq("user_id",user.id).eq("conversion_status","rejected")
      ]);
      if(clicks.error||events.error||rewards.error||verifiedEvents.error||pendingEvents.error||rejectedEvents.error)throw httpError("Affiliate report is temporarily unavailable.",503);
      const brokerCountKeys=[],brokerCountPromises=[];
      for(const broker of ["upstox","fyers","angel_one"]){
        brokerCountKeys.push(broker+":clicks");
        brokerCountPromises.push(serviceDb.from("affiliate_clicks").select("id",{count:"exact",head:true}).eq("user_id",user.id).eq("broker_name",broker));
        for(const status of ["pending","verified","rejected"]){
          brokerCountKeys.push(broker+":"+status);
          brokerCountPromises.push(serviceDb.from("affiliate_conversion_events").select("id",{count:"exact",head:true}).eq("user_id",user.id).eq("broker_name",broker).eq("conversion_status",status));
        }
      }
      const brokerCountResults=await Promise.all(brokerCountPromises);
      if(brokerCountResults.some(result=>result.error))throw httpError("Affiliate broker totals are temporarily unavailable.",503);
      const clickRows=clicks.data||[],eventRows=events.data||[],rewardRows=rewards.data||[];
      const byBroker={
        upstox:{clicks:0,pendingConversions:0,verifiedConversions:0,rejectedConversions:0},
        fyers:{clicks:0,pendingConversions:0,verifiedConversions:0,rejectedConversions:0},
        angel_one:{clicks:0,pendingConversions:0,verifiedConversions:0,rejectedConversions:0}
      };
      const conversionCounts={pending:0,verified:0,rejected:0};
      for(const row of clickRows)if(byBroker[row.broker_name])byBroker[row.broker_name].clicks++;
      for(const row of eventRows){
        if(conversionCounts[row.conversion_status]!==undefined)conversionCounts[row.conversion_status]++;
        if(byBroker[row.broker_name]){
          const key=row.conversion_status+"Conversions";
          if(byBroker[row.broker_name][key]!==undefined)byBroker[row.broker_name][key]++;
        }
      }
      brokerCountKeys.forEach((key,index)=>{
        const [broker,metric]=key.split(":");
        const count=brokerCountResults[index].count??0;
        if(metric==="clicks")byBroker[broker].clicks=count;
        else byBroker[broker][metric+"Conversions"]=count;
      });
      res.set("Cache-Control","private, no-store");
      return res.json({summary:{
        clicks:clicks.count??clickRows.length,
        pendingConversions:pendingEvents.count??conversionCounts.pending,
        verifiedConversions:verifiedEvents.count??conversionCounts.verified,
        rejectedConversions:rejectedEvents.count??conversionCounts.rejected,
        issuedRewards:rewards.count??rewardRows.length
      },byBroker,clicks:clickRows,conversions:eventRows,rewards:rewardRows});
    }catch(error){return res.status(error.status||500).json({error:error.status?error.message:"Affiliate report could not be loaded."});}
  });
  return router;
}

module.exports={APPROVED_BROKER_LINKS,ATTRIBUTION_DAYS,createReferralToken,sha256,conversionStatus,validEvent,createAffiliateRouter};

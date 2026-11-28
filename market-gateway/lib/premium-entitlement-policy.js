"use strict";
const DAY_MS=86400000;
const LIVE_TRIAL_DAYS=5;
const AFFILIATE_PREMIUM_DAYS=90;
const PREMIUM_PLANS=Object.freeze({month_1:Object.freeze({durationDays:30,pricePaise:9900}),month_3:Object.freeze({durationDays:90,pricePaise:19900}),month_6:Object.freeze({durationDays:180,pricePaise:39900}),year_1:Object.freeze({durationDays:365,pricePaise:79900})});
function timestamp(value){const n=typeof value==="number"?value:Date.parse(value);return Number.isFinite(n)?n:null;}
function resolveMarketAccess({trialStartedAt,trialEndsAt,premiumEndsAt,now=Date.now()}={}){
 const current=timestamp(now);
 if(current===null)throw new TypeError("A valid current timestamp is required.");
 const premiumEnd=premiumEndsAt==null?null:timestamp(premiumEndsAt);
 const trialStart=trialStartedAt==null?null:timestamp(trialStartedAt);
 const trialEnd=trialEndsAt==null?null:timestamp(trialEndsAt);
 if((premiumEndsAt!=null&&premiumEnd===null)||(trialStartedAt!=null&&trialStart===null)||(trialEndsAt!=null&&trialEnd===null))throw new TypeError("Entitlement timestamps must be valid.");
 const premiumActive=premiumEnd!==null&&premiumEnd>current;
 const trialActive=!premiumActive&&trialStart!==null&&trialEnd!==null&&trialEnd===trialStart+LIVE_TRIAL_DAYS*DAY_MS&&trialStart<=current&&trialEnd>current;
 return Object.freeze({tier:premiumActive?"premium":trialActive?"free_trial":"demo",liveMarketData:premiumActive||trialActive,demoTrading:true,marketReplay:true,premiumEndsAt:premiumActive?new Date(premiumEnd).toISOString():null,trialEndsAt:trialActive?new Date(trialEnd).toISOString():null});
}
function buildAffiliateRewardWindow({verified,verifiedAt}){
 if(verified!==true)return null;
 const start=timestamp(verifiedAt);
 if(start===null)throw new TypeError("A valid verification timestamp is required.");
 return Object.freeze({startsAt:new Date(start).toISOString(),endsAt:new Date(start+AFFILIATE_PREMIUM_DAYS*DAY_MS).toISOString(),durationDays:AFFILIATE_PREMIUM_DAYS});
}
module.exports={LIVE_TRIAL_DAYS,AFFILIATE_PREMIUM_DAYS,PREMIUM_PLANS,resolveMarketAccess,buildAffiliateRewardWindow};

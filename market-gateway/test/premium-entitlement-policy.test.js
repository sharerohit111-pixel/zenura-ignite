"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {resolveMarketAccess,buildAffiliateRewardWindow,PREMIUM_PLANS}=require("../lib/premium-entitlement-policy");
const start=Date.parse("2026-11-29T00:00:00.000Z");
test("new free user receives exactly five days of live data",()=>{const r=resolveMarketAccess({trialStartedAt:start,trialEndsAt:start+5*86400000,now:start+1});assert.equal(r.tier,"free_trial");assert.equal(r.liveMarketData,true);assert.equal(r.demoTrading,true);assert.equal(r.marketReplay,true);});
test("expired trial falls back to demo and replay only",()=>{const r=resolveMarketAccess({trialStartedAt:start,trialEndsAt:start+5*86400000,now:start+5*86400000});assert.equal(r.tier,"demo");assert.equal(r.liveMarketData,false);assert.equal(r.demoTrading,true);assert.equal(r.marketReplay,true);});
test("active Premium overrides expired trial",()=>{const r=resolveMarketAccess({trialStartedAt:start,trialEndsAt:start+5*86400000,premiumEndsAt:start+90*86400000,now:start+20*86400000});assert.equal(r.tier,"premium");assert.equal(r.liveMarketData,true);});
test("affiliate click alone cannot issue Premium",()=>{assert.equal(buildAffiliateRewardWindow({verified:false,verifiedAt:start}),null);});
test("verified affiliate conversion grants exactly 90 days",()=>{const r=buildAffiliateRewardWindow({verified:true,verifiedAt:start});assert.equal(Date.parse(r.endsAt)-Date.parse(r.startsAt),90*86400000);});
test("malformed six-day trial fails closed",()=>{const r=resolveMarketAccess({trialStartedAt:start,trialEndsAt:start+6*86400000,now:start+1});assert.equal(r.tier,"demo");assert.equal(r.liveMarketData,false);});

test("Premium one-time plans match the approved price schedule",()=>{assert.deepEqual(PREMIUM_PLANS,{month_1:{durationDays:30,pricePaise:9900},month_3:{durationDays:90,pricePaise:19900},month_6:{durationDays:180,pricePaise:39900},year_1:{durationDays:365,pricePaise:79900}});});

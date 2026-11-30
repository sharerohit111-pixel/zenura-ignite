"use strict";
const {isFreshQuote,quoteAgeMs}=require("./quote-freshness");
function normalizeProviderQuote(entry,instrumentKey,{now=Date.now(),maxAgeMs=15000}={}){
  if(!entry||typeof entry!=="object"||entry.instrument_token!==instrumentKey)
    throw Object.assign(new Error("Provider quote does not match the requested instrument."),{status:409});
  const ltp=Number(entry.last_price),tradeTime=Number(entry.last_trade_time);
  const ageMs=quoteAgeMs(tradeTime,now);
  if(!Number.isFinite(ltp)||ltp<=0||!isFreshQuote(tradeTime,maxAgeMs,now))
    throw Object.assign(new Error("No sufficiently fresh provider quote is available. Paper order rejected."),{status:409,quoteAgeMs:ageMs});
  const pricePaise=Math.round(ltp*100);
  if(!Number.isSafeInteger(pricePaise)||pricePaise<1)
    throw Object.assign(new Error("Provider quote exceeds supported price limits."),{status:409});
  return {pricePaise,tradeTimeMs:tradeTime,quoteAgeMs:ageMs};
}
// Portfolio marks are read-only. After the exchange closes, the broker's last
// traded price remains the correct available mark until a newer trade arrives.
// This relaxed normalizer is intentionally separate from order validation:
// MARKET orders continue to require normalizeProviderQuote's strict freshness.
function normalizePortfolioQuote(entry,instrumentKey,{now=Date.now(),freshForMs=15000,maxAgeMs=7*24*60*60*1000}={}){
  if(!entry||typeof entry!=="object"||entry.instrument_token!==instrumentKey)
    throw Object.assign(new Error("Provider portfolio quote does not match the requested instrument."),{status:409});
  const ltp=Number(entry.last_price),tradeTime=Number(entry.last_trade_time);
  const ageMs=quoteAgeMs(tradeTime,now);
  if(!Number.isFinite(ltp)||ltp<=0||ageMs===null||ageMs<0||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<0||ageMs>maxAgeMs)
    throw Object.assign(new Error("No valid last-traded portfolio price is available."),{status:409});
  const pricePaise=Math.round(ltp*100);
  if(!Number.isSafeInteger(pricePaise)||pricePaise<1)
    throw Object.assign(new Error("Provider portfolio price exceeds supported limits."),{status:409});
  return {pricePaise,tradeTimeMs:tradeTime,quoteAgeMs:ageMs,valuationStatus:ageMs<=freshForMs?"fresh":"last_traded"};
}
module.exports={normalizeProviderQuote,normalizePortfolioQuote};

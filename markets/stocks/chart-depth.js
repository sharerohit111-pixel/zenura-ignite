(function(root,factory){const api=factory(root.ZenuraChartTime);if(typeof module==="object"&&module.exports)module.exports=api;if(root)root.ZenuraChartDepth=api;})(typeof window!=="undefined"?window:globalThis,function(time){
 "use strict";
 function normalizeDepth(feed,now=Date.now()){
  const market=feed?.fullFeed?.marketFF;
  if(!market)return {status:"unavailable",bids:[],asks:[],tradeTimeMs:null};
  const quote=market.ltpc,tradeTimeMs=Number(quote?.ltt);
  if(!time?.isFreshQuote?.({ltp:Number(quote?.ltp),tradeTimeMs},now))return {status:"stale",bids:[],asks:[],tradeTimeMs:null};
  const levels=market?.marketLevel?.bidAskQuote;
  if(!Array.isArray(levels)||!levels.length)return {status:"unavailable",bids:[],asks:[],tradeTimeMs};
  const bids=[],asks=[];
  for(const row of levels){
   const bidP=Number(row?.bidP),bidQ=Number(row?.bidQ),askP=Number(row?.askP),askQ=Number(row?.askQ);
   if(Number.isFinite(bidP)&&bidP>0&&Number.isSafeInteger(bidQ)&&bidQ>0)bids.push({price:bidP,quantity:bidQ});
   if(Number.isFinite(askP)&&askP>0&&Number.isSafeInteger(askQ)&&askQ>0)asks.push({price:askP,quantity:askQ});
  }
  bids.sort((a,b)=>b.price-a.price);asks.sort((a,b)=>a.price-b.price);
  if(!bids.length&&!asks.length)return {status:"unavailable",bids:[],asks:[],tradeTimeMs};
  return {status:"fresh",bids:bids.slice(0,5),asks:asks.slice(0,5),tradeTimeMs};
 }
 return Object.freeze({normalizeDepth});
});

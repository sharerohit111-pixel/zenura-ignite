(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.ZenuraChartTime=api;
})(typeof window!=="undefined"?window:globalThis,function(){
  "use strict";
  const IST_OFFSET="+05:30";
  function partsAt(timestamp){
    if(!Number.isFinite(timestamp)||timestamp<=0)throw new TypeError("INVALID_CHART_TIMESTAMP");
    const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(timestamp));
    return Object.fromEntries(parts.filter(x=>x.type!=="literal").map(x=>[x.type,Number(x.value)]));
  }
  function localEpoch(p,hour=0,minute=0){
    const date=String(p.year).padStart(4,"0")+"-"+String(p.month).padStart(2,"0")+"-"+String(p.day).padStart(2,"0");
    return Date.parse(date+"T"+String(hour).padStart(2,"0")+":"+String(minute).padStart(2,"0")+":00"+IST_OFFSET);
  }
  function periodBucket(timestamp,period){
    const p=partsAt(timestamp);
    if(period?.type==="month")return localEpoch({...p,day:1});
    if(period?.type==="week"){
      const utcDay=new Date(Date.UTC(p.year,p.month-1,p.day)).getUTCDay();
      const back=(utcDay+6)%7;
      const monday=new Date(Date.UTC(p.year,p.month-1,p.day-back));
      return Date.parse(monday.toISOString().slice(0,10)+"T00:00:00"+IST_OFFSET);
    }
    if(period?.type==="day")return localEpoch(p);
    const span=Number(period?.span)||1,unit=period?.type==="hour"?60:1,size=span*unit;
    if(!Number.isInteger(size)||size<1||size>1440)throw new RangeError("INVALID_CHART_PERIOD");
    const minutes=p.hour*60+p.minute,sessionStart=period?.type==="hour"?9*60+15:0;
    const bucket=sessionStart+Math.floor((minutes-sessionStart)/size)*size;
    return localEpoch(p,Math.floor(bucket/60),((bucket%60)+60)%60);
  }
  function isFreshQuote(quote,now=Date.now(),options={}){
    const maxAgeMs=options.maxAgeMs??15000,maxFutureSkewMs=options.maxFutureSkewMs??5000;
    if(!quote||!Number.isFinite(now)||!Number.isFinite(quote.tradeTimeMs)||quote.tradeTimeMs<=0||
      !Number.isFinite(quote.ltp)||quote.ltp<=0||!Number.isFinite(maxAgeMs)||maxAgeMs<0||
      !Number.isFinite(maxFutureSkewMs)||maxFutureSkewMs<0)return false;
    const age=now-quote.tradeTimeMs;return age<=maxAgeMs&&age>=-maxFutureSkewMs;
  }
  function matchesChartRequest(request,current){
    return !!request&&!!current&&request.instrumentKey===current.instrument?.instrument_key&&
      request.timeframe===current.timeframe&&request.version===current.version;
  }
  // Historical bars may be old by design; reject malformed bars and timestamps
  // materially ahead of the local clock, never valid historical sessions.
  function normalizeCandles(candles,now=Date.now(),options={}){
    if(!Array.isArray(candles))return [];
    const futureSkewMs=options.maxFutureSkewMs??5000;
    if(!Number.isFinite(now)||!Number.isFinite(futureSkewMs)||futureSkewMs<0)return [];
    const byTime=new Map();
    for(const row of candles){
      if(!Array.isArray(row)||row.length<5)continue;
      const timestamp=typeof row[0]==="number"?row[0]:Date.parse(row[0]);
      const open=Number(row[1]),high=Number(row[2]),low=Number(row[3]),close=Number(row[4]);
      const volume=Number(row[5]??0),turnover=Number(row[7]??0);
      if(!Number.isFinite(timestamp)||timestamp<=0||timestamp>now+futureSkewMs)continue;
      if(![open,high,low,close,volume].every(Number.isFinite)||open<=0||high<=0||low<=0||close<=0||
        volume<0||high<low||high<Math.max(open,close)||low>Math.min(open,close))continue;
      const bar={timestamp,open,high,low,close,volume};
      if(Number.isFinite(turnover)&&turnover>=0&&turnover>0)bar.turnover=turnover;
      byTime.set(timestamp,bar);
    }
    return [...byTime.values()].sort((a,b)=>a.timestamp-b.timestamp);
  }
  return Object.freeze({partsAt,periodBucket,isFreshQuote,normalizeCandles,matchesChartRequest});
});

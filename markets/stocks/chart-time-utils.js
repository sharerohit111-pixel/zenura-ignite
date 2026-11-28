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
    const span=Number(period?.span)||1;
    const unit=period?.type==="hour"?60:1;
    const size=span*unit;
    if(!Number.isInteger(size)||size<1||size>1440)throw new RangeError("INVALID_CHART_PERIOD");
    const minutes=p.hour*60+p.minute;
    const sessionStart=period?.type==="hour"?9*60+15:0;
    const bucket=sessionStart+Math.floor((minutes-sessionStart)/size)*size;
    return localEpoch(p,Math.floor(bucket/60),((bucket%60)+60)%60);
  }
  function isFreshQuote(quote,now=Date.now(),options={}){
    const maxAgeMs=options.maxAgeMs??15000,maxFutureSkewMs=options.maxFutureSkewMs??5000;
    if(!quote||!Number.isFinite(now)||!Number.isFinite(quote.tradeTimeMs)||quote.tradeTimeMs<=0||
      !Number.isFinite(quote.ltp)||quote.ltp<=0||!Number.isFinite(maxAgeMs)||maxAgeMs<0||
      !Number.isFinite(maxFutureSkewMs)||maxFutureSkewMs<0)return false;
    const age=now-quote.tradeTimeMs;
    return age<=maxAgeMs&&age>=-maxFutureSkewMs;
  }
  return Object.freeze({partsAt,periodBucket,isFreshQuote});
});

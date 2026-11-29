"use strict";

function createLeaseHeartbeat({
 renew,
 onRenewed=()=>{},
 onLost=()=>{},
 onError=()=>{},
 intervalMs=20000,
 timeoutMs=8000,
 schedule=setInterval,
 cancel=clearInterval,
 scheduleTimeout=setTimeout,
 cancelTimeout=clearTimeout,
}){
 if(typeof renew!=="function"||typeof onRenewed!=="function"||typeof onLost!=="function"||
    typeof onError!=="function"||!Number.isSafeInteger(intervalMs)||intervalMs<1||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<1||typeof schedule!=="function"||
    typeof cancel!=="function"||typeof scheduleTimeout!=="function"||
    typeof cancelTimeout!=="function")throw new TypeError("Invalid lease heartbeat configuration");
 let timer=null,stopped=false,inFlight=false;
 const stop=()=>{if(stopped)return false;stopped=true;if(timer!==null)cancel(timer);timer=null;return true;};
 const tick=async()=>{
  if(stopped||inFlight)return;
  inFlight=true;
  let timeout=null;
  try{
   const renewal=Promise.resolve().then(renew);
   const deadline=new Promise((_,reject)=>{
    timeout=scheduleTimeout(()=>reject(Object.assign(
     new Error("Stream lease renewal timed out."),
     {code:"stream_lease_renewal_timeout",status:503}
    )),timeoutMs);
   });
   const renewed=await Promise.race([renewal,deadline]);
   if(stopped)return;
   if(renewed!==true){stop();onLost();return;}
   onRenewed();
  }catch(error){if(!stopped){stop();onError(error);}}
  finally{
   if(timeout!==null)cancelTimeout(timeout);
   inFlight=false;
  }
 };
 timer=schedule(()=>{void tick();},intervalMs);
 return {stop,tick};
}
module.exports={createLeaseHeartbeat};

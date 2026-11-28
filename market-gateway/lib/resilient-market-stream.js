"use strict";
function createResilientMarketStream({connect,onEvent,onStatus=()=>{},heartbeatTimeoutMs=15000,reconnectBaseMs=500,reconnectMaxMs=15000,maxReconnectAttempts=8,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=handle=>clearTimeout(handle)}){
 if(typeof connect!=="function"||typeof onEvent!=="function"||typeof onStatus!=="function"||typeof schedule!=="function"||typeof cancel!=="function"||!Number.isSafeInteger(heartbeatTimeoutMs)||heartbeatTimeoutMs<1000||!Number.isSafeInteger(reconnectBaseMs)||reconnectBaseMs<1||!Number.isSafeInteger(reconnectMaxMs)||reconnectMaxMs<reconnectBaseMs||!Number.isSafeInteger(maxReconnectAttempts)||maxReconnectAttempts<0)throw new TypeError("Resilient market stream dependencies or bounds are invalid.");
 let state="idle",connection=null,heartbeatTimer=null,reconnectTimer=null,attempts=0,generation=0,lastHeartbeatAtMs=null,lastErrorCode=null;
 function emitStatus(next,code=null){state=next;lastErrorCode=code;onStatus(Object.freeze({state,attempts,lastHeartbeatAtMs,errorCode:lastErrorCode}));}
 function clearTimer(which){if(which==="heartbeat"&&heartbeatTimer!==null){cancel(heartbeatTimer);heartbeatTimer=null;}if(which==="reconnect"&&reconnectTimer!==null){cancel(reconnectTimer);reconnectTimer=null;}}
 function armHeartbeat(runId){clearTimer("heartbeat");heartbeatTimer=schedule(()=>{heartbeatTimer=null;if(runId!==generation||state!=="connected")return;void disconnectAndRetry(runId,"heartbeat_timeout");},heartbeatTimeoutMs);}
 async function closeConnection(){const current=connection;connection=null;if(current&&typeof current.close==="function"){try{await current.close();}catch(_){}}}
 async function connectOnce(runId){
  if(runId!==generation||state==="stopped")return;emitStatus("connecting");
  try{const opened=await connect({onEvent(event){if(runId===generation&&state==="connected")onEvent(event);},onHeartbeat(atMs=Date.now()){if(runId!==generation||state!=="connected")return;lastHeartbeatAtMs=atMs;attempts=0;armHeartbeat(runId);emitStatus("connected");},onError(error){if(runId===generation&&state==="connected")void disconnectAndRetry(runId,error&&error.code||"provider_stream_error");}});
   if(!opened||typeof opened.close!=="function")throw Object.assign(new Error("Provider stream must return close()."),{code:"invalid_provider_stream"});
   if(runId!==generation||state==="stopped"){await opened.close();return;}connection=opened;emitStatus("connected");armHeartbeat(runId);
  }catch(error){if(runId===generation)await disconnectAndRetry(runId,error&&error.code||"provider_connect_failed");}
 }
 async function disconnectAndRetry(runId,code){
  if(runId!==generation||state==="stopped"||state==="disconnecting"||state==="reconnecting"||state==="failed")return;
  emitStatus("disconnecting",code);clearTimer("heartbeat");await closeConnection();if(runId!==generation||state==="stopped")return;
  if(attempts>=maxReconnectAttempts){emitStatus("failed",code||"reconnect_exhausted");return;}
  const delay=Math.min(reconnectMaxMs,reconnectBaseMs*(2**attempts));attempts+=1;emitStatus("reconnecting",code);
  reconnectTimer=schedule(()=>{reconnectTimer=null;if(runId===generation&&state==="reconnecting")void connectOnce(runId);},delay);
 }
 async function start(){if(state!=="idle")throw Object.assign(new Error("Market stream can only be started once."),{code:"invalid_stream_state"});const runId=++generation;await connectOnce(runId);return state==="connected"||state==="reconnecting";}
 async function stop(){if(state==="stopped")return false;generation+=1;clearTimer("heartbeat");clearTimer("reconnect");emitStatus("stopped");await closeConnection();return true;}
 return Object.freeze({start,stop,getStatus:()=>Object.freeze({state,attempts,lastHeartbeatAtMs,errorCode:lastErrorCode})});
}
module.exports={createResilientMarketStream};

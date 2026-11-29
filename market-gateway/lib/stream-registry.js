"use strict";

const stopCallbacks = new WeakMap();

function callbacksFor(registry, create = false) {
  let callbacks = stopCallbacks.get(registry);
  if (!callbacks && create) {
    callbacks = new Map();
    stopCallbacks.set(registry, callbacks);
  }
  return callbacks;
}

function reserveUserStream(registry,uid){
  if(!(registry instanceof Map)||typeof uid!=="string"||!uid)return null;
  if(registry.has(uid))return null;
  const reservation=Symbol("market-stream");
  registry.set(uid,reservation);
  return reservation;
}

function registerUserStreamStop(registry,uid,reservation,stop){
  if(!(registry instanceof Map)||typeof uid!=="string"||!uid||
     typeof stop!=="function"||!reservation||registry.get(uid)!==reservation)return false;
  callbacksFor(registry,true).set(uid,{reservation,stop});
  return true;
}

function stopUserStream(registry,uid){
  if(!(registry instanceof Map)||typeof uid!=="string"||!uid)return false;
  const current=registry.get(uid);
  const registered=callbacksFor(registry)?.get(uid);
  if(!current||!registered||registered.reservation!==current)return false;
  return registered.stop()===true;
}

function releaseUserStream(registry,uid,reservation){
  if(!(registry instanceof Map)||!reservation||registry.get(uid)!==reservation)return false;
  callbacksFor(registry)?.delete(uid);
  return registry.delete(uid);
}

module.exports={reserveUserStream,registerUserStreamStop,stopUserStream,releaseUserStream};

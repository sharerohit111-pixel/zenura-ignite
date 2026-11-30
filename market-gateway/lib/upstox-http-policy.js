"use strict";

const MAX_RETRY_AFTER_SECONDS=300;

function parseRetryAfter(value,nowMs=Date.now()){
  if(typeof value!=="string"||!value.trim())return null;
  const raw=value.trim();
  let seconds;
  if(/^\d+(?:\.\d+)?$/.test(raw))seconds=Math.ceil(Number(raw));
  else{
    const date=Date.parse(raw);
    if(!Number.isFinite(date))return null;
    seconds=Math.ceil((date-nowMs)/1000);
  }
  if(!Number.isFinite(seconds)||seconds<0)return null;
  return Math.min(MAX_RETRY_AFTER_SECONDS,Math.max(1,seconds));
}

function providerDiagnostic(payload){
 const candidate=Array.isArray(payload?.errors)?payload.errors[0]:payload?.error??payload?.errors;
 if(!candidate||typeof candidate!=="object")return {};
 const rawCode=candidate.errorCode??candidate.code??candidate.error_code;
 const rawMessage=candidate.message??candidate.errorMessage??candidate.error_message;
 const code=typeof rawCode==="string"||typeof rawCode==="number"?String(rawCode).replace(/[^A-Za-z0-9_.-]/g,"").slice(0,64):"";
 const message=typeof rawMessage==="string"?rawMessage.replace(/[\r\n\t]+/g," ").replace(/[^\x20-\x7E]/g,"").replace(/\s{2,}/g," ").trim().slice(0,180):"";
 return {...(code?{providerCode:code}:{}),...(message?{providerMessage:message}:{})};
}

function upstoxHttpError(response,{nowMs=Date.now(),payload=null}={}){
  const status=Number(response?.status);
  if(status===401)return Object.assign(new Error("Upstox authorization expired. Reconnect your Upstox account."),{
    status:401,code:"upstox_reconnect_required"
  });
  if(status===429){
    const retryAfterSeconds=parseRetryAfter(response?.headers?.get?.("retry-after")??null,nowMs);
    return Object.assign(new Error("Upstox rate limit reached. Try again later."),{
      status:429,code:"upstox_rate_limited",...(retryAfterSeconds===null?{}:{retryAfterSeconds})
    });
  }
  const diagnostic=providerDiagnostic(payload);
  if(status===403)return Object.assign(new Error("Upstox denied this API request. Check the connected app API permissions."+(diagnostic.providerMessage?" Provider: "+diagnostic.providerMessage:"")),{
    status:403,code:"upstox_api_access_denied",providerStatus:403,...diagnostic
  });
  if(status===400)return Object.assign(new Error("Upstox rejected the instrument or candle request. Refresh the instrument selection and retry."+(diagnostic.providerMessage?" Provider: "+diagnostic.providerMessage:"")),{
    status:400,code:"upstox_invalid_request",providerStatus:400,...diagnostic
  });
  return Object.assign(new Error("Upstox market-data request failed (HTTP "+(Number.isInteger(status)?status:"unknown")+")."+(diagnostic.providerMessage?" Provider: "+diagnostic.providerMessage:"")),{
    status:502,code:"upstream_provider_error",providerStatus:Number.isInteger(status)?status:null,...diagnostic
  });
}

module.exports={parseRetryAfter,upstoxHttpError,providerDiagnostic,MAX_RETRY_AFTER_SECONDS};

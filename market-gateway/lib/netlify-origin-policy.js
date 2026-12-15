"use strict";
const NETLIFY_SITE_HOST=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)--zenura-ignite-s-trade\.netlify\.app$/;
function isAllowedBrowserOrigin(origin,allowedOrigins=[]){
 if(typeof origin!=="string")return false;
 if(allowedOrigins.includes(origin))return true;
 try{
  const url=new URL(origin);
  if(url.protocol!=="https:"||url.username||url.password||url.port||url.pathname!=="/"||url.search||url.hash)return false;
  return NETLIFY_SITE_HOST.test(url.hostname);
 }catch(_){return false;}
}
module.exports={isAllowedBrowserOrigin,NETLIFY_SITE_HOST};

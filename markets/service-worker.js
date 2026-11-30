"use strict";
const BASE=new URL("./",self.registration.scope);
const CACHE_NAME="zenura-markets-shell-v5";
const SHELL=[
 "", "index.html","portal.css","pwa-register.js","language-toggle.js",
 "stocks/","stocks/index.html","stocks/stocks.css","stocks/workspace-shell.css","stocks/workspace-shell.js","stocks/broker-connect-modal.css","stocks/broker-connect-modal.js","stocks/order-workspace.css","stocks/chart-theme.css",
 "stocks/sse-parser.js","stocks/live-quote.js","stocks/reconnect-policy.js","stocks/paper-order-retry-policy.js",
 "stocks/chart-indicators.js","stocks/chart-engine.js","stocks/stocks.js","stocks/order-workspace.js","stocks/chart-theme.js",
 "stocks/supabase-client.js","stocks/connect.js","stocks/email-auth.js",
 "manifest.webmanifest","../crypto/icon.svg"
].map(path=>new URL(path,BASE).toString());
self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE_NAME);
  await cache.addAll(SHELL);
  await self.skipWaiting();
 })());
});
self.addEventListener("activate",event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith("zenura-markets-")&&key!==CACHE_NAME).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});
self.addEventListener("message",event=>{
 if(event.data?.type==="SKIP_WAITING")self.skipWaiting();
});
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET"||request.headers.has("authorization"))return;
 const url=new URL(request.url);
 if(url.origin!==BASE.origin||!url.pathname.startsWith(BASE.pathname)||url.searchParams.has("token"))return;
 if(request.mode==="navigate"){
  event.respondWith((async()=>{
   try{
    const response=await fetch(request,{cache:"no-store"});
    if(response.ok){const cache=await caches.open(CACHE_NAME);cache.put(request,response.clone()).catch(()=>{});}
    return response;
   }catch(_){
    const cached=await caches.match(request)||await caches.match(new URL("./",BASE).toString());
    return cached||new Response("ZENURA IGNITE is offline. Reconnect to load the latest market terminal.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
   }
  })());
  return;
 }
 if(["style","script","image","font"].includes(request.destination)||url.pathname.endsWith(".webmanifest")){
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE_NAME);
   try{
    const response=await fetch(request,{cache:"no-store"});
    if(response.ok)cache.put(request,response.clone()).catch(()=>{});
    return response;
   }catch(_){
    return await cache.match(request)||new Response("",{status:504});
   }
  })());
 }
});

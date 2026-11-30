(function(){
 "use strict";
 if(!("serviceWorker" in navigator))return;
 const scriptUrl=document.currentScript?.src;
 let wrap,status,button,registration=null,reloading=false,checking=false,reloadAfterActivation=false;
 function mountControl(){
  if(wrap||!document.body)return;
  const style=document.createElement("style");
  style.textContent=".zenura-app-update{position:relative;z-index:1200;display:flex;align-items:center;gap:6px;flex:0 0 auto;margin-left:auto;max-width:min(42vw,190px);padding:6px 8px;border:1px solid #b8ddd5;border-radius:999px;background:rgba(255,255,255,.97);color:#31546a;font:800 10px/1.2 system-ui,sans-serif;box-shadow:0 4px 14px rgba(31,61,89,.14)}.zenura-app-update button{border:0;border-radius:999px;padding:8px 10px;background:#159f91;color:#fff;font:900 10px system-ui,sans-serif;cursor:pointer;white-space:nowrap}.zenura-app-update span{min-width:0}";
  document.head.append(style);
  wrap=document.createElement("div");wrap.className="zenura-app-update";
  status=document.createElement("span");status.textContent="App updates";
  button=document.createElement("button");button.type="button";button.textContent="CHECK / UPDATE";
  wrap.append(status,button);const header=document.querySelector("header.top")||document.querySelector("header");if(header){header.append(wrap);}else{wrap.style.position="fixed";wrap.style.top="max(12px,env(safe-area-inset-top))";wrap.style.right="max(12px,env(safe-area-inset-right))";document.body.append(wrap);}
  button.addEventListener("click",()=>{
   if(registration?.waiting){reloadAfterActivation=Boolean(navigator.serviceWorker.controller);setStatus("Installing update…","UPDATING");registration.waiting.postMessage({type:"SKIP_WAITING"});return;}
   checkForUpdate(true);
  });
 }
 function onReady(callback){if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",callback,{once:true});else callback();}
 function setStatus(message,label){if(status)status.textContent=message;if(button&&label)button.textContent=label;}
 function watchInstallingWorker(worker){
  if(!worker)return;
  worker.addEventListener("statechange",()=>{
   if(worker.state==="installed"){
    if(registration?.waiting){setStatus("New version ready to install","UPDATE NOW");}
    else if(!navigator.serviceWorker.controller){setStatus("App is ready","CHECK AGAIN");}
   }else if(worker.state==="installing")setStatus("Downloading latest version…","DOWNLOADING");
   else if(worker.state==="redundant")setStatus("Update could not be installed","RETRY");
  });
 }
 function reloadOnce(){
  if(!reloadAfterActivation||reloading)return;
  reloading=true;setStatus("New version ready · Reloading…","UPDATING");location.reload();
 }
 navigator.serviceWorker.addEventListener("controllerchange",reloadOnce);
 async function checkForUpdate(manual){
  if(checking)return;checking=true;
  try{
   if(!registration)registration=await navigator.serviceWorker.getRegistration(new URL("./",scriptUrl||location.href).pathname);
   if(!registration){setStatus("Update service unavailable","RETRY");return;}
   if(registration.waiting){setStatus("New version ready to install","UPDATE NOW");return;}
   setStatus(manual?"Checking for updates…":"Checking updates…","CHECKING");
   await registration.update();
   if(registration.waiting){setStatus("New version ready to install","UPDATE NOW");return;}
   if(registration.installing){setStatus("Downloading latest version…","DOWNLOADING");watchInstallingWorker(registration.installing);return;}
   setStatus("App is up to date","CHECK AGAIN");
  }catch(error){console.warn("ZENURA update check failed:",error);setStatus("Could not check updates · Internet required","RETRY");}
  finally{checking=false;}
 }
 onReady(mountControl);
 window.addEventListener("load",()=>{
  const base=new URL("./",scriptUrl||location.href);
  const worker=new URL("service-worker.js",base);
  navigator.serviceWorker.register(worker,{scope:base.pathname,updateViaCache:"none"})
   .then(reg=>{registration=reg;reg.addEventListener("updatefound",()=>watchInstallingWorker(reg.installing));if(reg.waiting)setStatus("New version ready to install","UPDATE NOW");else checkForUpdate(false);})
   .catch(error=>{console.warn("ZENURA offline shell could not be registered:",error);setStatus("Update service unavailable","RETRY");});
 },{once:true});
 window.addEventListener("focus",()=>{if(registration)checkForUpdate(false);});
 setInterval(()=>{if(registration)checkForUpdate(false);},6*60*60*1000);
})();
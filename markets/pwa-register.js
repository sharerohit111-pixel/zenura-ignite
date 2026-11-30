(function(){
 "use strict";
 if(!("serviceWorker" in navigator))return;
 const style=document.createElement("style");
 style.textContent=".zenura-app-update{position:fixed;left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));z-index:1200;display:flex;align-items:center;gap:8px;max-width:min(92vw,330px);padding:9px 12px;border:1px solid #2a9d83;border-radius:999px;background:#082c2b;color:#b9ffeb;font:800 11px/1.25 system-ui,sans-serif;box-shadow:0 8px 28px #0005}.zenura-app-update button{border:0;border-radius:999px;padding:9px 12px;background:#70e5c7;color:#062b2b;font:900 11px system-ui,sans-serif;cursor:pointer}.zenura-app-update span{min-width:0}";
 document.head.append(style);
 const wrap=document.createElement("div");wrap.className="zenura-app-update";
 const status=document.createElement("span");status.textContent="App updates";
 const button=document.createElement("button");button.type="button";button.textContent="CHECK / UPDATE";
 wrap.append(status,button);document.body.append(wrap);
 let registration=null,reloading=false,checking=false;
 function setStatus(message,label){status.textContent=message;if(label)button.textContent=label;}
 function reloadOnce(){if(reloading)return;reloading=true;setStatus("New version ready · Reloading…","UPDATING");location.reload();}
 navigator.serviceWorker.addEventListener("controllerchange",reloadOnce);
 async function checkForUpdate(manual){
  if(checking)return;checking=true;
  try{
   if(!registration)registration=await navigator.serviceWorker.getRegistration(new URL("./",document.currentScript?.src||location.href).pathname);
   if(!registration){setStatus("Update service unavailable","RETRY");return;}
   setStatus(manual?"Checking for updates…":"Checking updates…","CHECKING");
   await registration.update();
   if(registration.waiting){setStatus("New version ready to install","UPDATE NOW");return;}
   if(registration.installing){setStatus("Downloading latest version…","DOWNLOADING");registration.installing.addEventListener("statechange",()=>{if(registration.installing?.state==="installed"&&navigator.serviceWorker.controller)reloadOnce();});return;}
   setStatus("App is up to date","CHECK AGAIN");
  }catch(error){console.warn("ZENURA update check failed:",error);setStatus("Could not check updates · Internet required","RETRY");}
  finally{checking=false;}
 }
 button.addEventListener("click",()=>{if(registration?.waiting){registration.waiting.postMessage({type:"SKIP_WAITING"});return;}checkForUpdate(true);});
 window.addEventListener("load",()=>{
  const scriptUrl=document.currentScript?.src;
  const base=new URL("./",scriptUrl||location.href);
  const worker=new URL("service-worker.js",base);
  navigator.serviceWorker.register(worker,{scope:base.pathname,updateViaCache:"none"})
   .then(reg=>{registration=reg;checkForUpdate(false);})
   .catch(error=>{console.warn("ZENURA offline shell could not be registered:",error);setStatus("Update service unavailable","RETRY");});
 },{once:true});
 window.addEventListener("focus",()=>{if(registration)checkForUpdate(false);});
 setInterval(()=>{if(registration)checkForUpdate(false);},6*60*60*1000);
})();
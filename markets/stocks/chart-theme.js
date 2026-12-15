(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root){
    root.ZenuraChartTheme=api;
    if(root.document){api.mount(root.document,()=>root.localStorage);api.mountFullscreen(root.document);}
  }
})(typeof window!=="undefined"?window:globalThis,function(){
  "use strict";
  const STORAGE_KEY="zenura-paper-chart-theme-v1";
  function normalizeTheme(value){return value==="light"?"light":"dark";}
  function nextTheme(value){return normalizeTheme(value)==="dark"?"light":"dark";}
  function actionLabel(theme,language){
    const hindi=language==="hi";
    if(theme==="light")return hindi?"रात्रि मोड":"NIGHT MODE";
    return hindi?"दिन मोड":"DAY MODE";
  }
  function mount(documentRef,getStorage){
    const button=documentRef?.getElementById?.("paper-chart-theme-toggle");
    const body=documentRef?.body;
    if(!button||!body)return null;
    let storage=null;
    try{storage=typeof getStorage==="function"?getStorage():null;}catch(_){}
    let theme="light";
    try{theme=normalizeTheme(storage?.getItem(STORAGE_KEY)||"light");}catch(_){}
    const languageButton=documentRef.getElementById("paper-language-toggle");
    function language(){return languageButton?.textContent?.trim()==="English"?"hi":"en";}
    function render(){
      body.dataset.chartTheme=theme;
      body.dataset.appTheme=theme==="light"?"day":"night";
      const meta=documentRef.querySelector?.('meta[name="theme-color"]');
      meta?.setAttribute("content",theme==="light"?"#f3f7f8":"#07111f");
      documentRef.dispatchEvent?.(new CustomEvent("zenura-chart-theme-change",{detail:{theme}}));
      button.textContent=actionLabel(theme,language());
      button.setAttribute("aria-pressed",String(theme==="light"));
      button.setAttribute("aria-label",theme==="light"?"Switch entire app to night mode":"Switch entire app to day mode");
    }
    function persist(){
      try{storage?.setItem(STORAGE_KEY,theme);}catch(_){}
    }
    button.addEventListener("click",()=>{
      theme=nextTheme(theme);
      render();
      persist();
    });
    languageButton?.addEventListener("click",render);
    documentRef.defaultView?.addEventListener("zenura-language-change",render);
    render();
    return {getTheme:()=>theme,setTheme(value){theme=normalizeTheme(value);render();persist();}};
  }
  function mountFullscreen(doc){
    const button=doc.getElementById("chart-fullscreen-toggle"),panel=doc.querySelector(".chart-panel");
    if(!button||!panel)return null;
    const view=doc.defaultView,orientation=view?.screen?.orientation;
    const tools=doc.getElementById("chart-quick-tools"),hint=doc.getElementById("chart-rotate-hint");
    let expanded=false,revision=0,locked=false,previousFocus=null;
    function render(){
      const hindi=doc.getElementById("paper-language-toggle")?.textContent?.trim()==="English";
      const label=expanded?(hindi?"पूरी स्क्रीन बंद करें":"Exit full screen"):(hindi?"पूरी स्क्रीन":"Full screen");
      button.textContent=expanded?"↙":"⛶";
      button.title=label;button.setAttribute("aria-label",label);button.setAttribute("aria-pressed",String(expanded));
      if(tools){tools.hidden=!expanded;tools.setAttribute("aria-label",hindi?"चार्ट उपकरण":"Chart tools");}
      if(hint)hint.textContent=hindi?"लैंडस्केप के लिए फोन घुमाएँ":"Rotate phone for landscape";
    }
    function setExpanded(value){
      expanded=Boolean(value);
      panel.classList.toggle("chart-expanded",expanded);
      doc.body.classList.toggle("chart-fullscreen-open",expanded);
      if(!expanded){panel.classList.remove("chart-tools-open");if(tools)tools.setAttribute("aria-expanded","false");if(hint)hint.hidden=true;}
      render();
      view?.requestAnimationFrame(()=>view.dispatchEvent(new Event("resize")));
    }
    function unlock(){if(locked){try{orientation?.unlock?.();}catch(_){}locked=false;}}
    async function leave(exitNative=true){
      revision++;unlock();setExpanded(false);
      if(exitNative&&doc.fullscreenElement===panel){try{await doc.exitFullscreen();}catch(_){}}
      previousFocus?.focus?.({preventScroll:true});previousFocus=null;
    }
    async function enter(){
      const ticket=++revision;previousFocus=doc.activeElement;
      setExpanded(true);
      try{if(panel.requestFullscreen&&!doc.fullscreenElement)await panel.requestFullscreen();}catch(_){}
      if(ticket!==revision||!expanded)return;
      try{
        if(!orientation?.lock)throw new Error("Orientation lock unavailable");
        await orientation.lock("landscape");
        if(ticket!==revision||!expanded){orientation.unlock?.();return;}
        locked=true;
      }catch(_){if(ticket===revision&&expanded&&hint)hint.hidden=false;}
    }
    button.addEventListener("click",()=>{if(expanded)leave();else enter();});
    tools?.addEventListener("click",()=>{const open=panel.classList.toggle("chart-tools-open");tools.setAttribute("aria-expanded",String(open));});
    doc.addEventListener("fullscreenchange",()=>{if(!doc.fullscreenElement&&expanded)leave(false);});
    doc.addEventListener("keydown",event=>{if(event.key==="Escape"&&expanded)leave();});
    view?.addEventListener("hashchange",()=>{if(expanded)leave();});
    view?.addEventListener("zenura-language-change",render);
    render();
    return {isExpanded:()=>expanded,setExpanded,enter,leave};
  }
  return {normalizeTheme,nextTheme,actionLabel,mount,mountFullscreen,STORAGE_KEY};
});

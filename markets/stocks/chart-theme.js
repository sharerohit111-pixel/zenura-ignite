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
    let expanded=false;
    function render(){
      const hindi=doc.getElementById("paper-language-toggle")?.textContent?.trim()==="English";
      button.textContent=expanded?(hindi?"↙ छोटा करें":"↙ EXIT FULL SCREEN"):(hindi?"⛶ पूरी स्क्रीन":"⛶ FULL SCREEN");
      button.setAttribute("aria-pressed",String(expanded));
    }
    function setExpanded(value){
      expanded=Boolean(value);
      panel.classList.toggle("chart-expanded",expanded);
      doc.body.classList.toggle("chart-fullscreen-open",expanded);
      render();
      doc.defaultView?.requestAnimationFrame(()=>doc.defaultView.dispatchEvent(new Event("resize")));
    }
    button.addEventListener("click",()=>{
      if(expanded){setExpanded(false);if(doc.fullscreenElement===panel)doc.exitFullscreen?.().catch(()=>{});return;}
      setExpanded(true);
      if(panel.requestFullscreen&&!doc.fullscreenElement){try{const pending=panel.requestFullscreen();pending?.catch(()=>{});}catch(_){}}
    });
    doc.addEventListener("fullscreenchange",()=>{if(!doc.fullscreenElement&&expanded)setExpanded(false);});
    doc.addEventListener("keydown",event=>{if(event.key==="Escape"&&expanded){setExpanded(false);if(doc.fullscreenElement===panel)doc.exitFullscreen?.().catch(()=>{});}});
    doc.defaultView?.addEventListener("hashchange",()=>{if(expanded){setExpanded(false);if(doc.fullscreenElement===panel)doc.exitFullscreen?.().catch(()=>{});}});
    doc.defaultView?.addEventListener("zenura-language-change",render);
    render();
    return {isExpanded:()=>expanded,setExpanded};
  }
  return {normalizeTheme,nextTheme,actionLabel,mount,mountFullscreen,STORAGE_KEY};
});

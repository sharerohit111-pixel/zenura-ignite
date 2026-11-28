"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const themeApi=require("../../markets/stocks/chart-theme.js");
class FakeCustomEvent{constructor(type,init={}){this.type=type;this.detail=init.detail;}}
global.CustomEvent=global.CustomEvent||FakeCustomEvent;
function element(){
 const listeners={};const attrs={};
 return {textContent:"",hidden:false,attrs,listeners,
  addEventListener(type,fn){(listeners[type]??=[]).push(fn);},
  setAttribute(name,value){attrs[name]=value;},
  click(){for(const fn of listeners.click||[])fn({target:this});}
 };
}
function documentHarness(storage){
 const button=element(),language=element(),listeners={};
 const body={dataset:{}};
 return {button,language,body,events:[],
  getElementById(id){return id==="paper-chart-theme-toggle"?button:id==="paper-language-toggle"?language:null;},
  addEventListener(type,fn){(listeners[type]??=[]).push(fn);},
  dispatchEvent(event){this.events.push(event);for(const fn of listeners[event.type]||[])fn(event);return true;},
  storage
 };
}
function storageHarness(initial=null){
 let value=initial;
 return {getItem(key){assert.equal(key,themeApi.STORAGE_KEY);return value;},
  setItem(key,next){assert.equal(key,themeApi.STORAGE_KEY);value=next;},
  get value(){return value;}};
}
test("chart theme toggle persists preference and exposes accessible state",()=>{
 const storage=storageHarness("dark"),doc=documentHarness(storage);
 const controller=themeApi.mount(doc,()=>storage);
 assert.equal(controller.getTheme(),"dark");
 assert.equal(doc.body.dataset.chartTheme,"dark");
 assert.equal(doc.button.attrs["aria-pressed"],"false");
 assert.equal(doc.button.attrs["aria-label"],"Switch charts to light theme");
 doc.button.click();
 assert.equal(controller.getTheme(),"light");
 assert.equal(storage.value,"light");
 assert.equal(doc.body.dataset.chartTheme,"light");
 assert.equal(doc.button.attrs["aria-pressed"],"true");
 assert.equal(doc.button.attrs["aria-label"],"Switch charts to dark theme");
});
test("chart theme preference restores across a fresh page mount",()=>{
 const storage=storageHarness("light"),first=documentHarness(storage);
 themeApi.mount(first,()=>storage);
 const second=documentHarness(storage),controller=themeApi.mount(second,()=>storage);
 assert.equal(controller.getTheme(),"light");
 assert.equal(second.body.dataset.chartTheme,"light");
 assert.equal(second.button.attrs["aria-pressed"],"true");
});
test("chart theme falls back safely when storage is unavailable and setTheme persists",()=>{
 const storage={getItem(){throw new Error("blocked");},setItem(){throw new Error("blocked");}};
 const doc=documentHarness(storage),controller=themeApi.mount(doc,()=>storage);
 assert.equal(controller.getTheme(),"dark");
 assert.doesNotThrow(()=>controller.setTheme("light"));
 assert.equal(doc.body.dataset.chartTheme,"light");
});
test("chart theme action label follows language selection",()=>{
 const storage=storageHarness("dark"),doc=documentHarness(storage);
 themeApi.mount(doc,()=>storage);
 doc.language.textContent="English";
 for(const fn of doc.language.listeners.click||[])fn();
 assert.equal(doc.button.textContent,"हल्का चार्ट");
 doc.language.textContent="हिन्दी";
 doc.dispatchEvent(new CustomEvent("zenura-language-change"));
 assert.equal(doc.button.textContent,"LIGHT CHART");
});

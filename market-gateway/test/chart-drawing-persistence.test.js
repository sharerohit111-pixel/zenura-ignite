"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");

function makeHarness(savedRows=[]){
  let nextId=1;
  const writes=[];
  const tables={paper_chart_preferences:[],paper_chart_drawings:savedRows,paper_chart_templates:[]};
  const builder=(table,operation="select",record=null)=>{
    const filters=[];
    const matches=row=>filters.every(([key,value])=>row?.[key]===value);
    return {
      select(){return this;},
      eq(key,value){filters.push([key,value]);return this;},
      order(){return this;},
      limit(){return this;},
      update(value){operation="update";record=value;return this;},
      insert(value){operation="insert";record=value;return this;},
      delete(){operation="delete";return this;},
      maybeSingle(){return Promise.resolve({data:null,error:null});},
      single(){
        if(operation==="insert"){
          const row={...record,drawing_id:"drawing-"+nextId++};
          tables[table].push(row);writes.push({operation,table,record:row});
          return Promise.resolve({data:{drawing_id:row.drawing_id},error:null});
        }
        return Promise.resolve({data:null,error:null});
      },
      then(resolve,reject){
        if(operation==="update"||operation==="delete"){
          writes.push({operation,table,record,filters:filters.slice()});
          if(operation==="delete")tables[table]=(tables[table]||[]).filter(row=>!matches(row));
          return Promise.resolve({data:null,error:null}).then(resolve,reject);
        }
        return Promise.resolve({data:(tables[table]||[]).filter(matches),error:null}).then(resolve,reject);
      }
    };
  };
  const supabase={from(table){return builder(table);}};
  const chart={
    overlays:[],setStyles(){},createIndicator(){},setDataLoader(){},setSymbol(){},setPeriod(){},
    getOverlays(){return this.overlays.slice();},getIndicators(){return [];},
    createOverlay(config){
      const id=config.id||"overlay-"+nextId++;
      const overlay={id,name:config.name,points:config.points||[],styles:config.styles||{},...config};
      this.overlays.push(overlay);return id;
    },
    removeOverlay({id}){this.overlays=this.overlays.filter(item=>item.id!==id);return true;}
  };
  const lib={init(){return chart;},dispose(){},registerOverlay(){},registerIndicator(){},getSupportedIndicators(){return [];},};
  const document={body:{dataset:{}},head:{appendChild(){}},addEventListener(){},dispatchEvent(){},getElementById(){return null;},querySelectorAll(){return [];}};
  const window={
    klinecharts:lib,document,console,Date,Map,Set,Promise,Array,Object,String,Number,Math,Intl,
    URLSearchParams,AbortSignal,setTimeout,clearTimeout,ResizeObserver:class{observe(){}disconnect(){}},
    ZENURA_MARKET_CONNECTOR:{getUserId(){return "user-1";}},
    addEventListener(){},requestAnimationFrame(callback){callback();}
  };
  window.window=window;window.globalThis=window;
  const context=vm.createContext(window);
  const source=fs.readFileSync(path.join(__dirname,"../../markets/stocks/chart-engine.js"),"utf8");
  vm.runInContext(source,context,{filename:"chart-engine.js"});
  const container={classList:{add(){}},textContent:""};
  return {api:window.ZenuraProfessionalChart,chart,container,supabase,tables,writes};
}
const optionsFor=(h,container=h.container)=>({
  container,instrument:{instrument_key:"NSE_EQ|TEST",trading_symbol:"TEST"},
  timeframe:"5m",gateway:"https://example.invalid",getAccessToken:async()=>"token",supabase:h.supabase
});

test("saved drawings survive remount and retain their Supabase identity",async()=>{
  const h=makeHarness();
  await h.api.mount(optionsFor(h));
  assert.equal(h.api.addDrawing("straightLine"),true);
  const created=h.chart.getOverlays()[0];
  assert.ok(created);
  created.points=[{timestamp:1800000000000,value:100},{timestamp:1800000000300,value:105}];
  created.styles={line:{color:"#4b9fff"}};
  created.onDrawEnd({overlay:created});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(h.tables.paper_chart_drawings.length,1);
  const saved=h.tables.paper_chart_drawings[0];
  assert.equal(saved.user_id,"user-1");
  assert.equal(saved.instrument_key,"NSE_EQ|TEST");
  assert.equal(saved.timeframe,"5m");
  assert.equal(saved.payload.overlayName,"straightLine");
  assert.equal(saved.payload.points.length,2);

  h.api.destroy();
  await h.api.mount(optionsFor(h,{classList:{add(){}},textContent:""}));
  const restored=h.chart.getOverlays();
  assert.equal(restored.length,1);
  assert.equal(restored[0].id,saved.drawing_id);
  assert.equal(restored[0].name,"straightLine");
  assert.equal(restored[0].points.length,2);
  restored[0].onRemoved({overlay:restored[0]});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.ok(h.writes.some(write=>write.operation==="delete"&&write.table==="paper_chart_drawings"));
  assert.equal(h.tables.paper_chart_drawings.length,0);
});

test("saved drawings load only for the authenticated user, instrument and timeframe",async()=>{
  const matching={drawing_id:"owned-current",user_id:"user-1",instrument_key:"NSE_EQ|TEST",timeframe:"5m",drawing_type:"TRENDLINE",payload:{overlayName:"straightLine",points:[{timestamp:1800000000000,value:100},{timestamp:1800000000300,value:105}]}};
  const h=makeHarness([
    matching,
    {...matching,drawing_id:"other-user",user_id:"user-2"},
    {...matching,drawing_id:"other-symbol",instrument_key:"NSE_EQ|OTHER"},
    {...matching,drawing_id:"other-period",timeframe:"15m"}
  ]);
  await h.api.mount(optionsFor(h));
  assert.deepEqual(h.chart.getOverlays().map(item=>item.id),["owned-current"]);
});

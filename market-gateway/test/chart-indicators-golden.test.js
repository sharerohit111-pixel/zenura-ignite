"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const indicators=require("../../markets/stocks/chart-indicators.js");

const bars=[
 {timestamp:Date.parse("2026-11-27T04:00:00+05:30"),open:10,high:12,low:9,close:11,volume:100},
 {timestamp:Date.parse("2026-11-27T04:05:00+05:30"),open:11,high:14,low:10,close:13,volume:200},
 {timestamp:Date.parse("2026-11-27T04:10:00+05:30"),open:13,high:15,low:12,close:14,volume:300},
 {timestamp:Date.parse("2026-11-27T04:15:00+05:30"),open:14,high:16,low:13,close:15,volume:400},
 {timestamp:Date.parse("2026-11-27T04:20:00+05:30"),open:15,high:17,low:14,close:16,volume:500}
];
const closeTo=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,actual+" != "+expected);

test("VWAP matches cumulative typical-price volume-weighted golden values",()=>{
 const values=indicators.vwap(bars);
 [10.6666666666667,11.7777777777778,12.7222222222222,13.5,14.2222222222222].forEach((v,i)=>closeTo(values[i],v));
});
test("ATR uses true range and Wilder smoothing with a period warm-up",()=>{
 assert.deepEqual(indicators.trueRanges(bars),[3,4,3,3,3]);
 const values=indicators.atr(bars,3);
 assert.deepEqual(values.slice(0,2),[null,null]);
 closeTo(values[2],10/3);
 closeTo(values[3],29/9);
 closeTo(values[4],85/27);
});
test("ADX directional movement and Wilder seed match monotonic-trend golden values",()=>{
 const values=indicators.adx(bars,3);
 assert.deepEqual(values.adx.slice(0,4),[null,null,null,null]);
 closeTo(values.plusDI[2],30);
 closeTo(values.minusDI[2],0);
 closeTo(values.adx[4],100);
});
test("stochastic K and D match rolling high-low and smoothing golden values",()=>{
 const values=indicators.stochastic(bars,3,2);
 assert.deepEqual(values.k.slice(0,2),[null,null]);
 closeTo(values.k[2],83.3333333333333);
 closeTo(values.k[3],83.3333333333333);
 closeTo(values.k[4],80);
 assert.equal(values.d[2],null);
 closeTo(values.d[3],83.3333333333333);
 closeTo(values.d[4],81.6666666666667);
});
test("MFI handles zero negative flow and waits for the requested lookback",()=>{
 const values=indicators.mfi(bars,2);
 assert.deepEqual(values.slice(0,2),[null,null]);
 assert.deepEqual(values.slice(2),[100,100,100]);
});
test("custom indicator registration exposes the supported calculation contracts",()=>{
 const definitions=[];
 assert.equal(indicators.register({registerIndicator(definition){definitions.push(definition);}}),true);
 assert.deepEqual(definitions.map(item=>item.name),["VWAP","ATR","ADX","STOCH","SUPERTREND","MFI"]);
 for(const definition of definitions)assert.equal(typeof definition.calc,"function");
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function loadChartEngine() {
  const listeners = [];
  const document = {
    body: { dataset: {} },
    addEventListener: (name, handler) => listeners.push([name, handler]),
    getElementById: () => null,
    querySelectorAll: () => []
  };
  const window = {
    document,
    addEventListener: (name, handler) => listeners.push([name, handler]),
    console,
    Intl,
    Date,
    Map,
    Set,
    Object,
    Array,
    Number,
    String,
    Math,
    Promise,
    URLSearchParams,
    AbortSignal,
    fetch: async () => { throw new Error("Network must not be used by normalization tests"); }
  };
  window.window = window;
  vm.runInNewContext(readFileSync("markets/stocks/chart-engine.js", "utf8"), { window, document, console, Intl, Date, Map, Set, Object, Array, Number, String, Math, Promise, URLSearchParams, AbortSignal });
  return window.ZenuraProfessionalChart;
}

test("chart engine exports all seven supported intervals", () => {
  const chart = loadChartEngine();
  assert.deepEqual(Object.keys(chart.periods), ["1m", "5m", "15m", "1h", "1D", "1W", "1M"]);
});

test("normalizes Upstox V3 candle arrays, converts epoch seconds and sorts ascending", () => {
  const chart = loadChartEngine();
  const bars = chart.normalizeBars([
    [1700000120, 102, 108, 99, 105, 1200, 0, 126000],
    ["2023-11-14T22:13:20.000Z", 105, 110, 103, 109, 900],
    [1699999900000, 100, 104, 98, 102, 800]
  ]);
  assert.equal(bars.length, 3);
  assert.deepEqual(Array.from(bars, bar => bar.timestamp), [1699999900000, 1700000000000, 1700000120000]);
  assert.equal(bars[2].volume, 1200);
  assert.equal(bars[2].turnover, 126000);
});

test("rejects malformed OHLC rows and keeps the last duplicate timestamp", () => {
  const chart = loadChartEngine();
  const bars = chart.normalizeBars([
    [1700000000000, 100, 99, 98, 101, 10],
    [1700000001000, 100, 105, 95, 102, 20],
    [1700000001000, 102, 108, 101, 107, 30],
    { timestamp: "not-a-date", open: 1, high: 2, low: 1, close: 2 },
    { timestamp: 1700000002000, open: 1, high: 0, low: 1, close: 1 }
  ]);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 107);
  assert.equal(bars[0].volume, 30);
});

test("mobile chart lifecycle rechecks size after viewport and page restoration", () => {
  const source = readFileSync("markets/stocks/chart-engine.js", "utf8");
  assert.match(source, /function scheduleChartResize\(\)/);
  assert.match(source, /requestAnimationFrame\(/);
  assert.match(source, /getBoundingClientRect\(\)/);
  assert.match(source, /window\.addEventListener\("resize",scheduleChartResize/);
  assert.match(source, /window\.addEventListener\("orientationchange",scheduleChartResize/);
  assert.match(source, /window\.addEventListener\("pageshow",scheduleChartResize/);
  assert.match(source, /document\.addEventListener\("visibilitychange"/);
  assert.match(source, /if\(!event\.persisted\)destroy\(\)/,
    "bfcache pagehide must preserve the chart instance");
});

test("reports historical candle request phases and returned bar counts", () => {
  const source = readFileSync("markets/stocks/chart-engine.js", "utf8");
  assert.match(source, /onDataStatus\?\.\(\{phase:"loading",source:"network"/);
  assert.match(source, /phase:bars\.length\?"loaded":"empty",source:"network",count:bars\.length/);
  assert.match(source, /phase:bars\.length\?"loaded":"empty",source:"cache",count:bars\.length/);
  assert.match(source, /phase:"error",message:error\?\.message/);
  const stocks = readFileSync("markets/stocks/stocks.js", "utf8");
  assert.match(stocks, /Loaded '\+status\.count\+' candles/);
  assert.match(stocks, /Upstox returned 0 candles/);
  assert.match(stocks, /Candle request failed/);
});

test("registers the KLineChart v10 loader after symbol and period and always resolves load failures", () => {
  const source = readFileSync("markets/stocks/chart-engine.js", "utf8");
  const mountStart = source.indexOf("async function mount(options)");
  const mountEnd = source.indexOf("function updateQuote", mountStart);
  const mount = source.slice(mountStart, mountEnd);
  const symbol = mount.indexOf("chart.setSymbol(");
  const period = mount.indexOf("chart.setPeriod(");
  const loader = mount.indexOf("chart.setDataLoader(");
  assert.ok(symbol >= 0 && period > symbol && loader > period,
    "KLineChart v10 requires symbol and period before its data loader");
  assert.match(mount, /catch\(error\)\{\s*context\?\.onDataStatus\?\.\(\{phase:"error"/);
  assert.match(mount, /params\.callback\(\[\],false\);\s*context\?\.onError\?\.\(error\);\s*\}/,
    "a failed REST request must complete getBars with an empty result and surface the error");
});

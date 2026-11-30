import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("markets/stocks/index.html", "utf8");
const modal = readFileSync("markets/stocks/broker-connect-modal.js", "utf8");
const referrals = readFileSync("markets/stocks/broker-referrals.js", "utf8");
const connector = readFileSync("markets/stocks/connect.js", "utf8");
const stocks = readFileSync("markets/stocks/stocks.js", "utf8");
const chartEngine = readFileSync("markets/stocks/chart-engine.js", "utf8");
const serviceWorker = readFileSync("markets/service-worker.js", "utf8");

test("broker modal markup and scripts are present in safe load order", () => {
  assert.match(html, /id="broker-connect-overlay"/);
  assert.match(html, /data-broker-login-grid/);
  assert.match(html, /data-broker-account-grid/);
  assert.match(html, /data-demo-mode/);
  const referralScript = html.indexOf('<script src="./broker-referrals.js"></script>');
  const modalScript = html.indexOf('<script src="./broker-connect-modal.js"></script>');
  const connectorScript = html.indexOf('<script type="module" src="./connect.js"></script>');
  assert.ok(referralScript >= 0 && modalScript > referralScript);
  assert.ok(connectorScript > modalScript);
});

test("only the approved broker providers and referral destinations are configured", () => {
  for (const provider of ['"upstox"', '"fyers"', '"angel_one"']) {
    assert.ok(modal.includes(provider), `missing provider ${provider}`);
  }
  assert.match(referrals, /https:\/\/upstox\.onelink\.me\//);
  assert.match(referrals, /https:\/\/fyers\.onelink\.me\//);
  assert.match(referrals, /https:\/\/angel-one\.onelink\.me\//);
  assert.doesNotMatch(modal + referrals, /dhan|zerodha/i);
});

test("referral links open safely and show commission disclosure", () => {
  assert.match(modal, /link\.target = "_blank"/);
  assert.match(modal, /noopener noreferrer sponsored/);
  assert.match(html, /S-TRADE may receive a referral commission or benefit/);
});

test("FYERS authorization is restricted to the official HTTPS auth endpoint", () => {
  assert.match(connector, /url\.protocol !== "https:"/);
  assert.match(connector, /url\.hostname !== "api-t1\.fyers\.in"/);
  assert.match(connector, /url\.pathname !== "\/api\/v3\/generate-authcode"/);
});

test("Angel One PIN and TOTP are cleared from fields and local credentials", () => {
  assert.match(modal, /pin\.value = "";\s*totp\.value = ""/);
  assert.match(modal, /credentials\.pin = ""; credentials\.totp = ""/);
  assert.match(modal, /\.finally\(\(\) => \{[\s\S]*?credentials\.pin = ""; credentials\.totp = "";[\s\S]*?pin\.value = ""; totp\.value = ""/);
});

test("demo action closes the broker modal and requests demo mode without a broker order", () => {
  assert.match(modal, /if \(target\.closest\("\[data-demo-mode\]"\)\)/);
  assert.match(modal, /window\.dispatchEvent\(new CustomEvent\("zenura-demo-mode-requested"\)\)/);
  assert.match(html, /No Broker Login Required/);
});

test("broker modal traps keyboard focus and supports Escape dismissal", () => {
  assert.match(modal, /event\.key === "Escape"/);
  assert.match(modal, /event\.key !== "Tab"/);
  assert.match(modal, /getFocusableElements\(\)/);
  assert.match(modal, /last\.focus\(\)/);
  assert.match(modal, /first\.focus\(\)/);
  assert.match(modal, /returnFocusTo\.focus\(\)/);
  assert.match(modal, /data-close-broker-modal.*?\.focus\(\)/s);
});

test("chart refresh never detaches the KLineChart-owned canvas", () => {
  const loadCandles = stocks.slice(stocks.indexOf("async function loadCandles()"), stocks.indexOf("timeframeButtons.forEach"));
  assert.ok(loadCandles.length > 0, "loadCandles implementation must exist");
  assert.equal(loadCandles.includes("chart.textContent"), false);
  assert.equal(loadCandles.includes("chart.append("), false);
  assert.ok(loadCandles.includes("Loading historical candles"));
  const symbolAt = chartEngine.indexOf("chart.setSymbol(");
  const periodAt = chartEngine.indexOf("chart.setPeriod(", symbolAt);
  const loaderAt = chartEngine.indexOf("chart.setDataLoader(", periodAt);
  assert.ok(symbolAt >= 0 && periodAt > symbolAt && loaderAt > periodAt,
    "KLineChart v10 requires symbol, period, then data loader");
  const resetAt = chartEngine.indexOf("chart.resetData()", loaderAt);
  assert.ok(resetAt > loaderAt, "Initial chart data must be explicitly reset after the v10 loader is registered");
  assert.ok(chartEngine.includes("container.__zenuraDataLoaderReady=false"), "new chart instances must register a fresh data loader");
  assert.ok(chartEngine.includes("if(container)container.__zenuraDataLoaderReady=false"), "disposing a chart must clear its loader marker");
});

test("market PWA invalidates the previous shell and precaches versioned chart assets", () => {
  assert.match(serviceWorker, /CACHE_NAME="zenura-markets-shell-v5"/);
  assert.match(serviceWorker, /stocks\/chart-engine\.js\?v=20261130-chart-cache-bust-9/);
  assert.match(serviceWorker, /stocks\/stocks\.js\?v=20261130-chart-cache-bust-9/);
  assert.match(serviceWorker, /key\.startsWith\("zenura-markets-"\)&&key!==CACHE_NAME/);
});

test("cash-equity selection accepts official NSE/BSE equity keys and clears stale signed-out status", () => {
  assert.match(stocks, /function isCashEquityInstrument\(item\)/);
  assert.ok(stocks.includes("String(item.segment||item.instrument_key||'').split('|')[0].toUpperCase()"));
  assert.match(stocks, /\['NSE_EQ','BSE_EQ'\]\.includes\(segment\)/);
  assert.match(stocks, /type==='EQ'\|\|type==='EQUITY'/);
  assert.match(stocks, /const cashEquity=isCashEquityInstrument\(selected\)/);
  assert.ok(stocks.includes("if(allowed&&(/^(?:Sign in to place a private paper order"));
  assert.ok(stocks.includes("paperBuy.disabled=!allowed;paperSell.disabled=!allowed"));
});

test("cash-equity ticket explains closed MARKET sessions and accepts pending DELIVERY LIMIT orders", () => {
  assert.ok(stocks.includes("function isIndianMarketSessionOpen()"));
  assert.ok(stocks.includes("MARKET orders cannot be placed now"));
  assert.ok(stocks.includes("order_type:orderType"));
  assert.ok(stocks.includes("limit_price_paise:limitPricePaise"));
  assert.ok(stocks.includes("LIMIT orders are accepted as pending DELIVERY paper orders. Automatic execution is currently disabled"));
  assert.ok(stocks.includes("Intraday LIMIT orders are not enabled yet. Choose Delivery LIMIT or Intraday MARKET."));
  assert.match(stocks,/if\(orderType==='LIMIT'&&product==='INTRADAY'\)/);
  assert.ok(!stocks.includes("Choose Delivery for a pending LIMIT order"));
  assert.ok(stocks.includes("data.status!=='PENDING'"));
  assert.ok(stocks.includes("activePaperOrderType"));
});

test("same-user auth refresh preserves the selected chart and paper-order workspace", () => {
  const start = stocks.indexOf("let activePrivateUserId=null;");
  const end = stocks.indexOf("window.ZENURA_INDIAN_MARKET", start);
  assert.ok(start >= 0 && end > start, "auth-ready handler must exist");
  const handler = stocks.slice(start, end);
  assert.match(handler, /if\(!nextUserId\)\s*\{[\s\S]*?clearPrivateSession\(\)/);
  assert.match(handler, /if\(activePrivateUserId&&activePrivateUserId!==nextUserId\)clearPrivateSession\(\)/);
  assert.doesNotMatch(handler, /const signedIn=[\s\S]*?;\s*clearPrivateSession\(\);\s*if/);
  assert.match(handler, /if\(selected\)loadCandles\(\)/);
});

test("deployed chart and stock scripts use cache-busted asset URLs", () => {
  assert.match(html, /chart-engine\.js\?v=20261130-chart-cache-bust-9/);
  assert.match(html, /stocks\.js\?v=20261130-chart-cache-bust-9/);
});

test("paper MARKET BUY and SELL share one guarded submit path", () => {
  assert.match(stocks, /let paperOrderSubmitting=false,paperOrderSubmitSeq=0/);
  assert.match(stocks, /async function submitPaperOrder\(side\)\s*\{\s*if\(paperOrderSubmitting\)return/);
  assert.match(stocks, /paperBuy\.addEventListener\('click',\(\)=>submitPaperOrder\('BUY'\)\)/);
  assert.match(stocks, /paperSell\.addEventListener\('click',\(\)=>submitPaperOrder\('SELL'\)\)/);
  assert.match(stocks, /order_type:orderType/);
  assert.match(stocks, /idempotency_key:pendingKey/);
  assert.match(stocks, /if\(orderType==='MARKET'&&!isIndianMarketSessionOpen\(\)\)/);
});

test("paper MARKET submit requires durable retry identity before network request", () => {
  const start = stocks.indexOf("async function submitPaperOrder(side)");
  const end = stocks.indexOf("paperBuy.addEventListener", start);
  const submit = stocks.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.ok(submit.indexOf("writePendingPaperOrder") < submit.indexOf("fetch(gateway+'/paper/orders'"));
  assert.match(submit, /if\(!window\.crypto\?\.randomUUID\)/);
  assert.match(submit, /if\(!retryPolicy\)/);
  assert.match(submit, /if\(paperOrderSubmitting\)return/);
});

test("paper order refresh reloads account, order history and combined P&L after accepted orders", () => {
  assert.ok(stocks.includes("async function refreshPaperViews()"));
  assert.ok(stocks.includes("loadPaperPortfolio(),loadPaperHistory()"));
  assert.ok(stocks.includes("loadCombinedPortfolio()"));
  const start = stocks.indexOf("async function submitPaperOrder(side)");
  const end = stocks.indexOf("paperBuy.addEventListener", start);
  const submit = stocks.slice(start, end);
  assert.equal((submit.match(/await loadPaperAccount\(\);await refreshPaperViews\(\)/g)||[]).length, 2);
});

test("Android storage fallback preserves retry key across localStorage failures", () => {
  assert.match(stocks, /const pendingOrderStorage=\(\(\)=>\{/);
  assert.match(stocks, /try\{if\(window\.localStorage\)candidates\.push\(window\.localStorage\);?\}catch\(_\)\{\}/);
  assert.match(stocks, /try\{if\(window\.sessionStorage\)candidates\.push\(window\.sessionStorage\);?\}catch\(_\)\{\}/);
  assert.match(stocks, /setItem\(key,value\)\{[\s\S]*?for\(const storage of candidates\)[\s\S]*?storage\.setItem\(key,value\);return/);
});

test("paper product mode is initialized before its order-type change listener is registered", () => {
  const declarationAt = stocks.indexOf("const paperProductMode=document.getElementById('paper-product-mode')");
  const listenerAt = stocks.indexOf("paperProductMode?.addEventListener('change'");
  assert.ok(declarationAt >= 0 && listenerAt > declarationAt,
    "paperProductMode must be initialized before listener binding to avoid a temporal-dead-zone crash");
});

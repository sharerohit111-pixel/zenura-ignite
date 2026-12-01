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
  assert.ok(symbolAt >= 0 && periodAt > symbolAt && loaderAt > periodAt, "KLineChart initialization order must follow v10 contract");
  assert.ok(chartEngine.includes("container.__zenuraDataLoaderReady=false"), "new chart instances must register a fresh data loader");
  assert.ok(chartEngine.includes("if(container)container.__zenuraDataLoaderReady=false"), "disposing a chart must clear its loader marker");
});

test("cash-equity selection accepts official NSE/BSE equity keys and clears stale signed-out status", () => {
  assert.match(stocks, /function isCashEquityInstrument\(item\)/);
  assert.ok(stocks.includes("String(item.segment||item.instrument_key||'').split('|')[0].toUpperCase()"));
  assert.match(stocks, /\['NSE_EQ','BSE_EQ'\]\.includes\(segment\)/);
  assert.match(stocks, /type==='EQ'\|\|type==='EQUITY'/);
  assert.match(stocks, /const cashEquity=isCashEquityInstrument\(selected\)/);
  assert.ok(stocks.includes("if(allowed&&/^Sign in to place a private paper order"));
  assert.ok(stocks.includes("paperBuy.disabled=!allowed;paperSell.disabled=!allowed"));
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
  assert.match(html, /chart-engine\.js\?v=20261201-pr391-cache-refresh-1/);
  assert.match(html, /stocks\.js\?v=20261201-pr391-cache-refresh-1/);
  assert.match(serviceWorker, /const CACHE_NAME="zenura-markets-shell-v5";/);
});


const optionTerminal = readFileSync("markets/stocks/option-chain-terminal.js", "utf8");

test("option-chain ticket exposes isolated Short Options MARKET actions", () => {
  assert.match(html, /id="oc-short-product"/);
  assert.match(html, /id="oc-short-sell"[^>]*>SELL TO OPEN SHORT/);
  assert.match(html, /id="oc-short-buy"[^>]*>BUY TO CLOSE SHORT/);
  assert.match(html, /BUY TO CLOSE only reduces an existing short/);
  assert.match(optionTerminal, /async function submitShortMarketOrder\(side\)/);
  assert.match(optionTerminal, /gateway\+"\/paper\/derivative\/short-market-orders"/);
  assert.match(optionTerminal, /JSON\.stringify\(\{instrument_key:selectedOption\.key,side,lots,product,idempotency_key:idempotencyKey\}\)/);
  assert.match(optionTerminal, /const shortPendingKey=pendingStorageKey\+":short:"\+uid/);
  assert.match(optionTerminal, /legacyPending\?\.fingerprint\?\.startsWith\(uid\+"\|"/);
  assert.match(optionTerminal, /sessionStorage\.setItem\(shortPendingKey,JSON\.stringify\(pending\)\)/);
  assert.match(optionTerminal, /const product=\$\("oc-short-product"\)\.value==="I"\?"I":"D"/);
  assert.match(optionTerminal, /oc-short-buy.*submitShortMarketOrder\("BUY"\)/);
  assert.match(optionTerminal, /oc-short-sell.*submitShortMarketOrder\("SELL"\)/);
  assert.match(optionTerminal, /No real broker order will be sent/);
});

test("queued live chart quotes are discarded when symbol or timeframe context changes", () => {
  const mountStart = chartEngine.indexOf("async function mount(options)");
  const mountEnd = chartEngine.indexOf("function updateQuote(quote)", mountStart);
  assert.ok(mountStart >= 0 && mountEnd > mountStart, "chart mount and quote updater must exist");
  const mount = chartEngine.slice(mountStart, mountEnd);
  const updateStart = mountEnd;
  const updateEnd = chartEngine.indexOf("function dispose()", updateStart);
  const update = chartEngine.slice(updateStart, updateEnd > updateStart ? updateEnd : undefined);
  assert.match(mount, /previousContext=context/);
  assert.match(mount, /previousContext\.instrument\?\.instrument_key!==nextContext\.instrument\?\.instrument_key/);
  assert.match(mount, /previousContext\.timeframe!==nextContext\.timeframe/);
  assert.match(mount, /if\(quoteContextChanged\)\{lastBar=null;pendingQuote=null;\}/);
  assert.match(update, /context:quoteContext/);
  assert.match(update, /queued\.context!==context/);
});

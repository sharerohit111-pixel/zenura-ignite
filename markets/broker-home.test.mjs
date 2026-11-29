import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("markets/index.html", "utf8");
const script = readFileSync("markets/broker-home.js", "utf8");
const css = readFileSync("markets/broker-home.css", "utf8");
const referrals = readFileSync("markets/stocks/broker-referrals.js", "utf8");
const languageToggle = readFileSync("markets/language-toggle.js", "utf8");

test("home screen includes isolated three-broker section and loads referrals before renderer", () => {
  assert.match(html, /data-home-brokers/);
  assert.ok(html.indexOf("./stocks/broker-referrals.js") < html.indexOf("./broker-home.js"));
  assert.match(html, /broker-home\.css/);
  for (const id of ["upstox", "fyers", "angel_one"]) assert.ok(script.includes(id));
});

test("home broker links use the approved referral configuration and safe external-link attributes", () => {
  for (const host of ["upstox.onelink.me", "fyers.onelink.me", "angel-one.onelink.me"]) assert.ok(referrals.includes(host));
  assert.match(script, /noopener noreferrer sponsored/);
  assert.match(script, /connect\.href = "\.\/stocks\//);
});

test("home cards remain responsive and use textContent for provider-controlled labels", () => {
  assert.match(css, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:720px\)/);
  assert.match(script, /description\.textContent = broker\.description/);
  assert.doesNotMatch(script, /innerHTML/);
});

test("broker home copy has Hindi translations for the persistent language toggle", () => {
  for (const phrase of ["Connect your broker account", "Connect Account", "Open Account ↗", "SUPPORTED BROKER CONNECTIONS"]) {
    assert.ok(languageToggle.includes(phrase));
  }
});

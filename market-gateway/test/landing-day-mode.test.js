"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "../..");
const read = (path) => readFileSync(join(root, path), "utf8");

test("Paper Trading landing page defaults to a readable white Day Mode", () => {
  const html = read("markets/index.html");
  const portal = read("markets/portal.css");
  const broker = read("markets/broker-home.css");
  const updates = read("markets/pwa-register.js");
  const manifest = read("markets/manifest.webmanifest");

  assert.match(html, /<meta name="theme-color" content="#f7faff">/);
  assert.match(manifest, /"background_color": "#f7faff"/);
  assert.match(manifest, /"theme_color": "#f7faff"/);
  assert.match(html, /href="\.\/portal\.css"/);
  assert.match(html, /href="\.\/broker-home\.css"/);
  assert.match(html, /id="paper-language-toggle"/);
  assert.match(portal, /:root\{color-scheme:light/);
  assert.ok(portal.includes("#f7faff"));
  assert.match(portal, /\.hero\{[^}]*background:linear-gradient\(145deg,#fff,#f9fcff\)/);
  assert.match(portal, /\.mode\{[^}]*background:linear-gradient\(145deg,#fff,#f7fbfe\)/);
  assert.match(broker, /\.broker-home\{[^}]*background:linear-gradient\(145deg,#fff,#f7fbfe\)/);
  assert.match(broker, /\.broker-home-card\{[^}]*background:linear-gradient\(150deg,#fff,#f7fafc\)/);
  assert.match(updates, /position:relative/);
  assert.match(updates, /document\.querySelector\("header\.top"\)\|\|document\.querySelector\("header"\)/);
  assert.match(updates, /background:rgba\(255,255,255,\.97\)/);
  assert.match(updates, /background:#159f91/);
});

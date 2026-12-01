"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {isAllowedBrowserOrigin}=require("../lib/netlify-origin-policy");
test("allows exact numbered Netlify deploy-preview host for this site",()=>{
 assert.equal(isAllowedBrowserOrigin("https://deploy-preview-380--zenura-ignite-s-trade.netlify.app"),true);
});
test("allows unique Netlify deploy-id preview host for this site",()=>{
 assert.equal(isAllowedBrowserOrigin("https://6b0e64b05999cbfed91d55d2--zenura-ignite-s-trade.netlify.app"),true);
});
test("allows exact Netlify branch-deploy host for this site",()=>{
 assert.equal(isAllowedBrowserOrigin("https://feature-s-trade-short-option-market-gateway-2026-11-30--zenura-ignite-s-trade.netlify.app"),true);
});
test("does not allow unrelated Netlify sites or lookalike domains",()=>{
 assert.equal(isAllowedBrowserOrigin("https://example--zenura-ignite-s-trade.netlify.app.evil.test"),false);
 assert.equal(isAllowedBrowserOrigin("https://example--other-site.netlify.app"),false);
 assert.equal(isAllowedBrowserOrigin("http://deploy-preview-380--zenura-ignite-s-trade.netlify.app"),false);
});
test("does not allow opaque origins or non-root origin URLs",()=>{
 assert.equal(isAllowedBrowserOrigin("null"),false);
 assert.equal(isAllowedBrowserOrigin("https://deploy-preview-380--zenura-ignite-s-trade.netlify.app/path"),false);
});
test("keeps explicit exact allow-list entries working",()=>{
 assert.equal(isAllowedBrowserOrigin("https://zenuraignite.com",["https://zenuraignite.com"]),true);
});

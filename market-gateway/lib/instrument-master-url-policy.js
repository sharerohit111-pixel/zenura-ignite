"use strict";
const {isPinnedHttpsFetch}=require("./instrument-master-pinned-https");
function fail(message, code = "instrument_master_source_rejected") {
  throw Object.assign(new Error(message), { status: 502, code });
}
function canonicalHttpsUrl(value) {
  let url;
  try { url = new URL(value); } catch { fail("Instrument master source URL is invalid."); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.hash || (url.port && url.port !== "443")) {
    fail("Instrument master source must be a credential-free HTTPS URL on the default port.");
  }
  url.hostname = url.hostname.toLowerCase();
  return url;
}
function matchApprovedSource(url, approvedSources) {
  if (!Array.isArray(approvedSources) || approvedSources.length === 0) fail("Instrument master exact-source allowlist is not configured.");
  if (!approvedSources.some(value => {
    try { return canonicalHttpsUrl(value).href === url.href; } catch { return false; }
  })) fail("Instrument master URL is not an explicitly approved exact source.");
}
/**
 * Redirects are disabled. validateTarget MUST enforce public-address and egress
 * policy at connection time, including DNS-rebinding protection. A preflight
 * DNS lookup is insufficient; native fetch does not pin resolved addresses.
 */
async function fetchApprovedInstrumentMaster(fetchImpl, sourceUrl, {
  approvedSources, validateTarget, timeoutSignal = AbortSignal.timeout, timeoutMs = 15000
} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("Instrument master fetch implementation is required.");
  if (!isPinnedHttpsFetch(fetchImpl)) fail("Instrument master fetch implementation must enforce DNS-pinned public-address networking.");
  if (typeof validateTarget !== "function") fail("Instrument master outbound network guard is not configured.");
  if (typeof timeoutSignal !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new TypeError("Instrument master timeout configuration is invalid.");
  const url = canonicalHttpsUrl(sourceUrl);
  matchApprovedSource(url, approvedSources);
  await validateTarget(Object.freeze({ protocol:url.protocol, hostname:url.hostname, port:url.port || "443", href:url.href }));
  let response;
  try {
    response = await fetchImpl(url.href, {
      redirect:"error", signal:timeoutSignal(timeoutMs),
      headers:{
        Accept:"application/json, application/gzip, application/octet-stream",
        "User-Agent":"ZENURA-IGNITE-Market-Master/1.0",
        "Cache-Control":"no-cache"
      }
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError" || error?.code === "instrument_master_ssrf_blocked" || error?.code === "instrument_master_dns_timeout") throw error;
    throw Object.assign(new Error("Instrument master upstream request failed or attempted a redirect."), {
      status:502, code:"instrument_master_upstream_unavailable", cause:error
    });
  }
  if (!response || response.url !== url.href) {
    try { await response?.body?.cancel?.(); } catch {}
    fail("Instrument master response URL differs from the approved exact source.");
  }
  return response;
}
module.exports = { fetchApprovedInstrumentMaster, canonicalHttpsUrl };

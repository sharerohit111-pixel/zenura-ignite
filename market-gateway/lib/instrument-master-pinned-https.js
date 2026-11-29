"use strict";

const dns = require("node:dns").promises;
const https = require("node:https");
const { BlockList, isIP } = require("node:net");
const { Readable } = require("node:stream");
const pinnedFetchImplementations=new WeakSet();

const blocked = new BlockList();
for (const [range, prefix] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
  ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],
  ["192.0.2.0",24],["192.31.196.0",24],["192.52.193.0",24],["192.88.99.0",24],["192.168.0.0",16],["192.175.48.0",24],
  ["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],
  ["224.0.0.0",4],["240.0.0.0",4]
]) blocked.addSubnet(range,prefix,"ipv4");

for (const [range,prefix] of [
  ["2001::",23],["2001:db8::",32],["2001:2::",48],["2001:10::",28],
  ["2002::",16],["3fff::",20]
]) blocked.addSubnet(range,prefix,"ipv6");

function mappedIpv4(address) {
  const value=address.toLowerCase().split("%")[0];
  const dotted=value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if(dotted) return dotted[1];
  if (!value.includes(":")) return null;
  const halves=value.split("::");
  if (halves.length>2) return null;
  const left=halves[0]?halves[0].split(":"):[];
  const right=halves[1]?halves[1].split(":"):[];
  const groups=halves.length===2
    ? [...left,...Array(8-left.length-right.length).fill("0"),...right]
    : left;
  if(groups.length!==8||groups.slice(0,5).some(group=>parseInt(group||"0",16)!==0)||parseInt(groups[5],16)!==0xffff) return null;
  const high=parseInt(groups[6],16),low=parseInt(groups[7],16);
  return [high>>8,high&255,low>>8,low&255].join(".");
}

function isPublicAddress(address) {
  const family=isIP(address);
  if(family===4) return !blocked.check(address,"ipv4");
  if(family!==6) return false;
  const mapped=mappedIpv4(address);
  if(mapped) return isPublicAddress(mapped);
  const first=parseInt(address.split(":")[0]||"0",16);
  if(first<0x2000||first>0x3fff) return false;
  return !blocked.check(address,"ipv6");
}

async function resolvePublicAddress(hostname, lookupAll=dns.lookup, {dnsTimeoutMs=5000}={}) {
  if(!Number.isSafeInteger(dnsTimeoutMs)||dnsTimeoutMs<=0) throw new TypeError("DNS timeout must be a positive integer.");
  let timer;
  let records;
  try {
    records=await Promise.race([
      lookupAll(hostname,{all:true,verbatim:true}),
      new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Object.assign(new Error("Instrument master DNS resolution timed out."),{code:"instrument_master_dns_timeout",status:502})),dnsTimeoutMs);
      })
    ]);
  } finally { if(timer) clearTimeout(timer); }
  if(!Array.isArray(records)||records.length===0) throw new Error("Instrument master hostname did not resolve.");
  for(const record of records) {
    if(!record||!isPublicAddress(record.address)) {
      throw Object.assign(new Error("Instrument master hostname resolved to a non-public or special-use address."),{code:"instrument_master_ssrf_blocked",status:502});
    }
  }
  return Object.freeze({...records[0]});
}

/**
 * Fetch-compatible HTTPS transport that resolves once, rejects every non-public
 * answer, then pins the socket lookup callback to the validated address. TLS
 * still verifies the original hostname; redirects are never followed.
 */
function createPinnedHttpsFetch({lookupAll=dns.lookup,dnsTimeoutMs=5000,requestImpl=https.request}={}) {
  if(typeof lookupAll!=="function") throw new TypeError("DNS lookup implementation is required.");
  if(typeof requestImpl!=="function") throw new TypeError("HTTPS request implementation is required.");
  const fetchPinned=async function fetchPinned(input,options={}) {
    const url=new URL(typeof input==="string"?input:input.url);
    if(url.protocol!=="https:"||url.username||url.password||url.port&&url.port!=="443") {
      throw Object.assign(new Error("Pinned instrument-master transport accepts only credential-free default-port HTTPS."),{code:"instrument_master_ssrf_blocked",status:502});
    }
    if(options.redirect!=="error") throw new TypeError("Instrument-master redirects must remain disabled.");
    if(options.method&&options.method!=="GET") throw new TypeError("Instrument-master transport only permits GET.");
    if(options.signal?.aborted) throw options.signal.reason||new Error("Instrument-master request aborted.");
    const pinned=await resolvePublicAddress(url.hostname,lookupAll,{dnsTimeoutMs});
    return new Promise((resolve,reject)=>{
      let settled=false;
      const finishError=error=>{if(!settled){settled=true;reject(error);}};
      const request=requestImpl({
        protocol:"https:",hostname:url.hostname,port:443,path:url.pathname+url.search,
        method:"GET",headers:options.headers,servername:isIP(url.hostname)?undefined:url.hostname,agent:false,
        signal:options.signal,
        lookup(_hostname,lookupOptions,callback) {
          const result={address:pinned.address,family:pinned.family};
          if(lookupOptions&&lookupOptions.all) callback(null,[result]);
          else callback(null,result.address,result.family);
        }
      },response=>{
        const headers=new Headers();
        for(const [name,value] of Object.entries(response.headers)) {
          if(Array.isArray(value)) headers.set(name,value.join(", "));
          else if(value!==undefined) headers.set(name,String(value));
        }
        settled=true;
        resolve({
          ok:response.statusCode>=200&&response.statusCode<300,
          status:response.statusCode,
          url:url.href,
          headers,
          body:Readable.toWeb(response)
        });
      });
      request.once("error",finishError);
      request.end();
    });
  };
  pinnedFetchImplementations.add(fetchPinned);
  return fetchPinned;
}

function isPinnedHttpsFetch(value) { return typeof value==="function" && pinnedFetchImplementations.has(value); }

module.exports={createPinnedHttpsFetch,isPinnedHttpsFetch,resolvePublicAddress,isPublicAddress};

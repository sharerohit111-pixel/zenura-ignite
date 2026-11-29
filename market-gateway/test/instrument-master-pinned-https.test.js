"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {Readable}=require("node:stream");
const {isPublicAddress,resolvePublicAddress,createPinnedHttpsFetch,isPinnedHttpsFetch}=require("../lib/instrument-master-pinned-https");

test("allows representative globally routable IPv4 and IPv6 addresses",()=>{
 for(const ip of ["8.8.8.8","1.1.1.1","2606:4700:4700::1111","2001:4860:4860::8888"]) assert.equal(isPublicAddress(ip),true,ip);
});

test("rejects private, loopback, link-local, shared and special-use IPv4 ranges",()=>{
 for(const ip of ["0.0.0.0","10.1.2.3","100.64.0.1","127.0.0.1","169.254.1.1","172.16.0.1","192.168.1.1","192.31.196.1","192.52.193.1","192.175.48.1","198.18.0.1","224.0.0.1","255.255.255.255"]) assert.equal(isPublicAddress(ip),false,ip);
});

test("rejects non-global and special-use IPv6 ranges",()=>{
 for(const ip of ["::","::1","fe80::1","fc00::1","ff02::1","2001:db8::1","2001:20::1","2001:2::1","2001:10::1","2002::1","3fff::1"]) assert.equal(isPublicAddress(ip),false,ip);
});

test("normalizes dotted and hexadecimal IPv4-mapped IPv6 before classification",()=>{
 for(const ip of ["::ffff:127.0.0.1","::ffff:7f00:1","::ffff:0a00:1"]) assert.equal(isPublicAddress(ip),false,ip);
 assert.equal(isPublicAddress("::ffff:0808:0808"),true);
});

test("rejects a DNS answer set containing even one private or special-use address",async()=>{
 await assert.rejects(resolvePublicAddress("attacker.example",async()=>[
  {address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}
 ]),error=>error.code==="instrument_master_ssrf_blocked");
});

test("pins the selected address only after every DNS answer passes public-address validation",async()=>{
 const pinned=await resolvePublicAddress("assets.example.test",async()=>[
  {address:"8.8.8.8",family:4},{address:"2606:4700:4700::1111",family:6}
 ]);
 assert.deepEqual(pinned,{address:"8.8.8.8",family:4});
});

test("exposes only the guarded transport factory for policy integration",()=>{
 const fetchPinned=createPinnedHttpsFetch({lookupAll:async()=>[{address:"8.8.8.8",family:4}]});
 assert.equal(typeof fetchPinned,"function");
 assert.equal(isPinnedHttpsFetch(fetchPinned),true);
});

test("bounds DNS resolution and fails closed when resolver stalls",async()=>{
 await assert.rejects(resolvePublicAddress("slow.example",()=>new Promise(()=>{}),{dnsTimeoutMs:5}),
  error=>error.code==="instrument_master_dns_timeout");
});

test("uses the validated DNS address for the actual HTTPS socket lookup",async()=>{
 let requestOptions;
 const requestImpl=(options,onResponse)=>{
  requestOptions=options;
  const request=new EventEmitter();
  request.end=()=>{
   options.lookup(options.hostname,{all:true},(error,records)=>{
    assert.ifError(error);
    assert.deepEqual(records,[{address:"8.8.8.8",family:4}]);
    const upstream=Readable.from(["ok"]);upstream.statusCode=200;upstream.headers={"content-type":"application/json"};onResponse(upstream);
   });
  };
  return request;
 };
 const fetchPinned=createPinnedHttpsFetch({
  lookupAll:async()=>[{address:"8.8.8.8",family:4}],requestImpl
 });
 const response=await fetchPinned("https://assets.example.test/master.json.gz",{redirect:"error"});
 assert.equal(response.url,"https://assets.example.test/master.json.gz");
 assert.equal(requestOptions.hostname,"assets.example.test");
 assert.equal(requestOptions.servername,"assets.example.test");
 assert.equal(requestOptions.agent,false);
 assert.equal(requestOptions.method,"GET");
});

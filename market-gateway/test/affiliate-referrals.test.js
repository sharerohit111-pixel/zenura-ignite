"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {APPROVED_BROKER_LINKS,ATTRIBUTION_DAYS,sha256,conversionStatus,validEvent,createAffiliateRouter}=require("../lib/affiliate-referrals");

test("approved short links are preserved byte-for-byte and no query parameters are added",()=>{
  assert.deepEqual(APPROVED_BROKER_LINKS,{
    upstox:"https://upstox.onelink.me/0H1s/5CAYMN",
    fyers:"https://fyers.onelink.me/cj1P/l3nujhwy",
    angel_one:"https://angel-one.onelink.me/Wjgr/gw4o5lz2"
  });
  for(const url of Object.values(APPROVED_BROKER_LINKS))assert.equal(new URL(url).search,"");
});
test("attribution window is 90 days and token hashes are deterministic SHA-256",()=>{
  assert.equal(ATTRIBUTION_DAYS,90);
  assert.match(sha256("opaque-token"),/^[a-f0-9]{64}$/);
  assert.equal(sha256("opaque-token"),sha256("opaque-token"));
});
test("conversion verification requires provider event, attribution token and evidence timestamps",()=>{
  const event={verified:true,providerEventId:"evt-1",attributionToken:"A".repeat(40),evidenceReference:"partner-export-row-1",providerEventAt:"2026-11-29T00:00:00Z",verifiedAt:"2026-11-29T00:01:00Z"};
  assert.equal(validEvent(event),true);
  assert.equal(validEvent({...event,verified:false}),false);
  assert.equal(validEvent({...event,attributionToken:""}),false);
  assert.equal(validEvent({...event,evidenceReference:""}),false);
});
test("pending and rejected states require provider authentication and never masquerade as verified",()=>{
  const base={providerEventId:"evt-state",attributionToken:"A".repeat(40),evidenceReference:"provider-evidence",providerEventAt:"2026-11-29T00:00:00Z"};
  assert.equal(conversionStatus({...base,status:"pending",providerAuthenticated:true}),"pending");
  assert.equal(validEvent({...base,status:"pending",providerAuthenticated:true}),true);
  assert.equal(validEvent({...base,status:"pending",providerAuthenticated:false}),false);
  assert.equal(validEvent({...base,status:"rejected",providerAuthenticated:true}),true);
  assert.equal(validEvent({...base,status:"verified",verified:true,verifiedAt:"2026-11-29T00:01:00Z"}),true);
  assert.equal(validEvent({...base,status:"verified",providerAuthenticated:true}),false);
  assert.equal(validEvent({...base,status:"unknown",providerAuthenticated:true}),false);
});

test("router refuses to start without trusted dependencies",()=>{
  assert.throws(()=>createAffiliateRouter({}),/Express/);
});
test("router mounts only the explicit click, redirect, webhook and report routes",()=>{
  const routes=[];
  const router={post:(p)=>routes.push("POST "+p),get:(p)=>routes.push("GET "+p)};
  const express={Router:()=>router};
  createAffiliateRouter({express,auth:async()=>({user:{id:"u"}}),serviceDb:{},adapters:{}});
  assert.deepEqual(routes,["POST /click","GET /redirect/:broker/:token","POST /webhooks/:broker","GET /report"]);
});

test("click recording stores only the token hash and redirects to the exact approved broker URL",async()=>{
  const routes={post:{},get:{}};
  const stored={};
  const router={post:(path,handler)=>{routes.post[path]=handler;},get:(path,handler)=>{routes.get[path]=handler;}};
  const serviceDb={from:(table)=>{
    assert.equal(table,"affiliate_clicks");
    const query={
      insert:(row)=>{Object.assign(stored,row);return query;},
      select:()=>query,
      single:async()=>({data:{id:"click-1",broker_name:stored.broker_name,clicked_at:stored.clicked_at,attribution_expires_at:stored.attribution_expires_at},error:null}),
      eq:()=>query,
      maybeSingle:async()=>({data:{id:"click-1",broker_name:stored.broker_name,attribution_expires_at:stored.attribution_expires_at,click_token_hash:stored.click_token_hash},error:null})
    };
    return query;
  }};
  const fixedNow=Date.parse("2026-11-29T00:00:00.000Z"),token="A".repeat(43);
  createAffiliateRouter({express:{Router:()=>router},auth:async()=>({user:{id:"user-1"}}),serviceDb,now:()=>fixedNow,tokenFactory:()=>token});
  const response=()=>({headers:{},statusCode:200,body:null,location:null,set(k,v){this.headers[k]=v;return this;},status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;},redirect(v,url){this.statusCode=v;this.location=url;return this;}});
  const clickRes=response();
  await routes.post["/click"]({body:{broker:"upstox"}},clickRes);
  assert.equal(clickRes.statusCode,201);
  assert.equal(stored.click_token_hash,sha256(token));
  assert.equal(stored.user_id,"user-1");
  assert.equal(Date.parse(stored.attribution_expires_at)-fixedNow,90*86400000);
  assert.equal(clickRes.body.token,token);
  assert.equal(clickRes.body.redirectUrl,"/affiliate/redirect/upstox/"+token);
  const redirectRes=response();
  await routes.get["/redirect/:broker/:token"]({params:{broker:"upstox",token}},redirectRes);
  assert.equal(redirectRes.statusCode,302);
  assert.equal(redirectRes.location,APPROVED_BROKER_LINKS.upstox);
  assert.equal(redirectRes.headers["Referrer-Policy"],"no-referrer");
});
test("conversion endpoint fails closed when no verified broker adapter is configured",async()=>{
  const routes={post:{},get:{}};
  const router={post:(path,handler)=>{routes.post[path]=handler;},get:()=>{}};
  createAffiliateRouter({express:{Router:()=>router},auth:async()=>({user:{id:"user-1"}}),serviceDb:{},adapters:{}});
  const res={statusCode:200,body:null,status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;}};
  await routes.post["/webhooks/:broker"]({params:{broker:"fyers"}},res);
  assert.equal(res.statusCode,503);
  assert.equal(res.body.code,"broker_verification_unavailable");
});

test("affiliate report returns exact per-broker counts independent of the 500-row detail window",async()=>{
  const routes={post:{},get:{}};
  const router={post:(path,handler)=>{routes.post[path]=handler;},get:(path,handler)=>{routes.get[path]=handler;}};
  const expected={
    "affiliate_clicks:upstox":601,"affiliate_clicks:fyers":42,"affiliate_clicks:angel_one":17,
    "affiliate_conversion_events:upstox:pending":11,"affiliate_conversion_events:upstox:verified":8,"affiliate_conversion_events:upstox:rejected":3,
    "affiliate_conversion_events:fyers:pending":4,"affiliate_conversion_events:fyers:verified":5,"affiliate_conversion_events:fyers:rejected":2,
    "affiliate_conversion_events:angel_one:pending":1,"affiliate_conversion_events:angel_one:verified":9,"affiliate_conversion_events:angel_one:rejected":6
  };
  const serviceDb={from:(table)=>{
    const filters={};
    let head=false;
    const query={
      select:(_fields,options={})=>{head=options.head===true;return query;},
      eq:(key,value)=>{filters[key]=value;return query;},
      order:()=>query,
      limit:()=>query,
      then:(resolve,reject)=>{
        const key=table+":"+filters.broker_name+(filters.conversion_status?":"+filters.conversion_status:"");
        let count;
        if(filters.broker_name)count=expected[key]??0;
        else if(table==="affiliate_clicks")count=660;
        else if(table==="affiliate_conversion_events")count=49;
        else count=12;
        const data=head?null:
          table==="affiliate_clicks"?[{id:"recent-click",broker_name:"upstox",clicked_at:"2026-11-29T00:00:00Z",attribution_expires_at:"2027-02-27T00:00:00Z"}]:
          table==="affiliate_conversion_events"?[{id:"recent-event",broker_name:"upstox",conversion_status:"pending",provider_event_at:"2026-11-29T00:00:00Z",created_at:"2026-11-29T00:00:00Z"}]:
          [{source_reference:"reward-1",status:"active",starts_at:"2026-11-29T00:00:00Z",ends_at:"2027-02-27T00:00:00Z"}];
        return Promise.resolve({data,count,error:null}).then(resolve,reject);
      }
    };
    return query;
  }};
  createAffiliateRouter({express:{Router:()=>router},auth:async()=>({user:{id:"user-report"}}),serviceDb});
  const res={statusCode:200,body:null,headers:{},set(k,v){this.headers[k]=v;return this;},status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;}};
  await routes.get["/report"]({params:{}},res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.byBroker.upstox.clicks,601);
  assert.equal(res.body.byBroker.fyers.clicks,42);
  assert.equal(res.body.byBroker.angel_one.clicks,17);
  assert.equal(res.body.byBroker.upstox.pendingConversions,11);
  assert.equal(res.body.byBroker.upstox.verifiedConversions,8);
  assert.equal(res.body.byBroker.upstox.rejectedConversions,3);
  assert.equal(res.body.byBroker.fyers.verifiedConversions,5);
  assert.equal(res.body.byBroker.angel_one.rejectedConversions,6);
  assert.equal(res.body.summary.clicks,660);
  assert.equal(res.body.clicks.length,1);
});

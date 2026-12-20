const upstream='https://s-trade-market-gateway-staging.up.railway.app';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const sym=/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX|NSE_FO|BSE_FO)\|[A-Za-z0-9 ._-]{1,80}$/;
async function gatewayFetch(path,params={},key){const url=new URL(path,upstream);for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),12000);try{return await fetch(url.toString(),{headers:{...(key?{Authorization:'Bearer '+key}:{}),Accept:'application/json'},signal:controller.signal,redirect:'manual'})}finally{clearTimeout(timer)}}
async function upstreamGet(path,params,key){return gatewayFetch('/bb/v1/'+path,params,key)}
// Private demo is deny-by-default. Configure the verified owner's immutable B&B user ID
// in the Worker, never a client-supplied account name or header.
export async function privateDemoAccess(req,env,now=Date.now()){
 const owner=env.BB_DEMO_OWNER_USER_ID;
 if(typeof owner!=='string'||!owner.trim()||owner.length>128)return {allowed:false,status:503,reason:'private_demo_not_configured'};
 const token=(req.headers.get('Cookie')||'').match(/(?:^|;\s*)__Host-bb_session=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(!token)return {allowed:false,status:401,reason:'private_demo_sign_in_required'};
 try{
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
  const user=await env.BB_DB.prepare('SELECT user_id FROM bb_sessions WHERE token_hash=? AND expires_at>?').bind(digest,now).first();
  if(!user)return {allowed:false,status:401,reason:'private_demo_sign_in_required'};
  if(typeof user.user_id!=='string'||user.user_id!==owner)return {allowed:false,status:403,reason:'private_demo_owner_only'};
  return {allowed:true};
 }catch{return {allowed:false,status:503,reason:'private_demo_auth_unavailable'};}
}

function failureType(e){return e?.name==='AbortError'?'gateway_timeout':e instanceof TypeError?'gateway_fetch_failed':'gateway_request_failed'}
export async function marketApi(req,env){const u=new URL(req.url),path=u.pathname.slice('/api/market/'.length),key=env.BB_MARKET_SERVICE_KEY;
if(req.method!=='GET')return json({message:'Method not allowed'},405);
const access=await privateDemoAccess(req,env);
if(!access.allowed){
 const messages={private_demo_not_configured:'Private demo owner is not configured',private_demo_sign_in_required:'Sign in to your private demo account',private_demo_owner_only:'Private demo is restricted to the owner',private_demo_auth_unavailable:'Private demo authentication unavailable'};
 if(path==='status')return json({source:'S-TRADE',dataAccess:'not_enabled',streaming:false,live:false,connectionReason:access.reason,executionEnabled:false,privateDemo:true});
 return json({code:access.reason,message:messages[access.reason]},access.status);
}
if(path==='status'){
 const configured=typeof key==='string'&&key.length>=32;let reachable=false,service=null,serviceAuthenticated=false,reason='gateway_unavailable',healthHttpStatus=null,apiHttpStatus=null,healthFailure=null;
 const [health,api]=await Promise.allSettled([gatewayFetch('/health'),upstreamGet('status',{},configured?key:null)]);
 if(health.status==='fulfilled'){healthHttpStatus=health.value.status;reachable=health.value.ok;}else healthFailure=failureType(health.reason);
 if(api.status==='fulfilled'){const r=api.value;apiHttpStatus=r.status;reachable=reachable||r.status>=200&&r.status<500;
 if(r.status===404)reason='bb_gateway_route_missing';else if(r.status===401)reason=configured?'service_auth_failed':'service_key_missing';else if(r.status===503)reason='gateway_access_not_enabled';else if(r.ok&&configured){try{const s=await r.json();if(s.source==='S-TRADE'&&s.serviceAuthenticated===true){serviceAuthenticated=true;if(s.dataAccess==='enabled'){service=s;reason=null}else reason=['provider_token_missing','market_data_disabled','distribution_approval_pending','regulatory_approval_pending','rights_configuration_incomplete'].includes(s.connectionReason)?s.connectionReason:'provider_configuration_incomplete'}else reason='unverified_gateway_response'}catch{reason='unverified_gateway_response'}}else reason='gateway_unavailable';
 }else reason=failureType(api.reason);
 return json({source:'S-TRADE',upstreamReachable:reachable,dataAccess:service?'enabled':'not_enabled',historical:service?.historical===true,quoteSnapshots:service?.quoteSnapshots===true,streaming:service?.streaming===true,live:service?.streaming===true&&service?.sharedFeed?.connected===true&&Number(service?.sharedFeed?.freshSnapshots)>0,connectionReason:reason,serviceAuthenticated,serviceKeyConfigured:configured,healthHttpStatus,apiHttpStatus,healthFailure,executionEnabled:false,privateDemo:true})
}
if(path==='session'){const exchange=u.searchParams.get('exchange');if(!['NSE','BSE'].includes(exchange))return json({message:'Invalid exchange'},400);const no={source:'S-TRADE',exchange,verified:false,open:false,reason:'session_not_verified'};if(typeof key!=='string'||key.length<32)return json(no);try{const r=await upstreamGet('session',{exchange},key);if(!r.ok)return json(no);return json(validateExchangeSession(await r.json(),exchange))}catch{return json(no)}}
if(!['instruments','candles','quotes','stream'].includes(path))return json({message:'Not found'},404);
if(path==='stream'){
 const symbol=u.searchParams.get('symbol')||'';
 if(!sym.test(symbol))return json({message:'Invalid instrument'},400);
 if(typeof key!=='string'||key.length<32)return json({message:'Market service connection not configured'},503);
 try{
  const r=await upstreamGet('stream',{symbol},key);
  if(!r.ok){await r.body?.cancel();return json({message:r.status===429?'Market service busy':r.status===400?'Streaming unavailable for this instrument':'Authorized live feed unavailable'},r.status===429?429:r.status===400?400:503);}
  if(!/^text\/event-stream(?:;|$)/i.test(r.headers.get('Content-Type')||'')||!r.body){await r.body?.cancel();return json({message:'Unverified stream response'},502);}
  return new Response(r.body,{headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'}});
 }catch{return json({message:'Market stream temporarily unavailable'},503)}
}
if(!key||key.length<32)return json({code:'service_entitlement_required',message:'B&B market service connection is not configured.'},503);
const q=u.searchParams,p={};if(path==='instruments'){p.q=(q.get('q')||'').trim();p.segment=q.get('segment')||'equity';if(!p.q||p.q.length>50||!['equity','indices','futures','options'].includes(p.segment))return json({message:'Invalid search'},400)}
else{p.symbol=q.get('symbol')||'';if(!sym.test(p.symbol))return json({message:'Invalid instrument'},400);if(path==='candles'){p.resolution=q.get('resolution');p.from=q.get('from');p.to=q.get('to');if(!['1m','5m','15m','1h','1D','1W','1M'].includes(p.resolution)||![p.from,p.to].every(v=>typeof v==='string'&&/^(\d{10}|\d{4}-\d{2}-\d{2})$/.test(v)))return json({message:'Invalid historical range'},400)}}
try{const r=await upstreamGet(path,p,key);if(!r.ok)return json({message:r.status===429?'Market service busy. Retry shortly.':'Market data currently unavailable'},r.status===429?429:503);const d=await r.json();if(d.source!=='S-TRADE'||(path!=='instruments'&&d.symbol!==p.symbol))return json({message:'Unverified market response'},502);return json(d)}catch{return json({message:'Market service temporarily unavailable'},503)}
}

export function validateExchangeSession(data,exchange,now=Date.now()){
 const no={source:'S-TRADE',exchange,verified:false,open:false,reason:'session_not_verified'};
 if(!['NSE','BSE'].includes(exchange)||data?.source!=='S-TRADE'||data.exchange!==exchange||data.verified!==true||!Number.isSafeInteger(now))return no;
 const {checkedAt,openAtMs,closeAtMs,validUntilMs,sessionDate}=data;
 if(![checkedAt,openAtMs,closeAtMs,validUntilMs].every(Number.isSafeInteger)||checkedAt>now+1000||now-checkedAt>10000||openAtMs>=closeAtMs||closeAtMs-openAtMs>86400000||typeof sessionDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate))return no;
 const localDate=new Date(now+19800000).toISOString().slice(0,10),midnight=Date.parse(sessionDate+'T00:00:00+05:30');
 if(sessionDate!==localDate||!Number.isFinite(midnight)||openAtMs<midnight||closeAtMs>midnight+86400000)return no;
 if(data.open!==true||now<openAtMs||now>=closeAtMs)return {source:'S-TRADE',exchange,verified:true,open:false,sessionDate,checkedAt,openAtMs,closeAtMs,reason:'session_closed'};
 if(validUntilMs<now||validUntilMs>=closeAtMs||validUntilMs>checkedAt+5000)return no;
 return {source:'S-TRADE',exchange,verified:true,open:true,sessionDate,checkedAt,openAtMs,closeAtMs,validUntilMs};
}

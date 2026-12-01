"use strict";

// User-scoped FYERS v3 and Angel One SmartAPI REST transports.
// Tokens are loaded from the requesting user's encrypted broker_connections row;
// no shared broker credential or market-data cache is used here.
const { decryptUpstoxToken } = require("./upstox-token-crypto");
const { loadConnection } = require("./user-broker-authenticated-socket-clients");

const FYERS_BASE = "https://api-t1.fyers.in/api/v3";
const ANGEL_BASE = "https://apiconnect.angelone.in";

function fail(provider, message, status = 502, code = provider + "_rest_request_failed") {
  throw Object.assign(new Error(message), { status, code });
}
function required(value, name) {
  if (typeof value !== "string" || !value.trim() || value.length > 16384 || /[\\x00-\\x1f\\x7f]/.test(value)) {
    throw new TypeError(name + " is invalid.");
  }
  return value;
}
function dateTime(value, name) {
  const text = required(value, name);
  if (!/^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}$/.test(text) || !Number.isFinite(Date.parse(text.replace(" ", "T") + ":00+05:30"))) {
    throw new TypeError(name + " must use YYYY-MM-DD HH:mm in IST.");
  }
  return text;
}
function safeInterval(value) {
  const allowed = new Set(["1","2","3","5","10","15","20","30","45","60","120","180","240","D","1D","1W","1M"]);
  if (!allowed.has(String(value))) throw new TypeError("FYERS candle resolution is invalid.");
  return String(value);
}
function angelInterval(value) {
  const map = {"1":"ONE_MINUTE","3":"THREE_MINUTE","5":"FIVE_MINUTE","10":"TEN_MINUTE","15":"FIFTEEN_MINUTE","30":"THIRTY_MINUTE","60":"ONE_HOUR","D":"ONE_DAY"};
  const result = map[String(value)];
  if (!result) throw new TypeError("Angel One candle interval is unsupported.");
  return result;
}
async function readJson(fetchProvider, readProviderJson, url, options, provider) {
  const response = await fetchProvider(url, options, 15000);
  const payload = await readProviderJson(response, { maxBytes: 2 * 1024 * 1024 });
  if (!response.ok) fail(provider, provider + " REST request failed.", response.status);
  return payload;
}
function createFyersRestMarketDataClient({serviceDb,encryptionKey,clientId,fetchProvider,readProviderJson,now=()=>Date.now()}={}) {
  if (!serviceDb || !encryptionKey || !clientId || typeof fetchProvider!=="function" || typeof readProviderJson!=="function" || typeof now!=="function") {
    throw new TypeError("FYERS REST client dependencies are incomplete.");
  }
  async function request(args,path,params) {
    const userId=required(args?.userId,"userId");
    const row=await loadConnection({serviceDb,userId,brokerName:"fyers",now});
    let token=decryptUpstoxToken(row.access_token_ciphertext,encryptionKey);
    try {
      required(token,"FYERS access token");
      const url=FYERS_BASE+path+"?"+new URLSearchParams(params);
      return await readJson(fetchProvider,readProviderJson,url,{method:"GET",headers:{Authorization:clientId+":"+token,Accept:"application/json"}}, "fyers");
    } finally { token=""; }
  }
  return Object.freeze({
    providerId:"fyers",
    async getHealth(){return {healthy:true,checkedAtMs:now()};},
    async getQuote(args){const symbol=required(args?.symbol,"FYERS native symbol");return request(args,"/data/quotes",{symbols:symbol});},
    async getDepth(args){const symbol=required(args?.symbol,"FYERS native symbol");return request(args,"/data/depth",{symbol,ohlcv_flag:"1"});},
    async getCandles(args){
      const symbol=required(args?.symbol,"FYERS native symbol");
      const resolution=safeInterval(args?.resolution);
      const from=dateTime(args?.from,"from"),to=dateTime(args?.to,"to");
      const fromMs=Date.parse(from.replace(" ","T")+":00+05:30"),toMs=Date.parse(to.replace(" ","T")+":00+05:30");
      if(fromMs>=toMs) throw new TypeError("Candle date range must be increasing.");
      return request(args,"/data/history",{symbol,resolution,date_format:"0",range_from:String(Math.floor(fromMs/1000)),range_to:String(Math.floor(toMs/1000)),cont_flag:"1"});
    },
  });
}
function createAngelOneRestMarketDataClient({serviceDb,encryptionKey,apiKey,clientLocalIp,clientPublicIp,macAddress,sourceId="WEB",fetchProvider,readProviderJson,now=()=>Date.now()}={}) {
  if (!serviceDb || !encryptionKey || !apiKey || typeof fetchProvider!=="function" || typeof readProviderJson!=="function" || typeof now!=="function") {
    throw new TypeError("Angel One REST client dependencies are incomplete.");
  }
  async function request(args,path,body) {
    const userId=required(args?.userId,"userId");
    const row=await loadConnection({serviceDb,userId,brokerName:"angel_one",now});
    let session;
    try { session=JSON.parse(decryptUpstoxToken(row.access_token_ciphertext,encryptionKey)); }
    catch { fail("angelone","Angel One encrypted session is invalid.",403,"angelone_session_invalid"); }
    try {
      const jwt=required(session?.jwtToken,"Angel One JWT");
      const feed=required(session?.feedToken,"Angel One feed token");
      const headers={
        "Content-Type":"application/json",Accept:"application/json",
        Authorization:"Bearer "+jwt,"X-PrivateKey":apiKey,"x-api-key":apiKey,
        "x-client-code":required(row.provider_account_ref,"Angel One client code"),
        "x-feed-token":feed,
        "X-ClientLocalIP":required(clientLocalIp,"Angel One local IP"),
        "X-ClientPublicIP":required(clientPublicIp,"Angel One public IP"),
        "X-MACAddress":required(macAddress,"Angel One MAC address"),
        "X-UserType":"USER","X-SourceID":sourceId,
      };
      return await readJson(fetchProvider,readProviderJson,ANGEL_BASE+path,{method:"POST",headers,body:JSON.stringify(body)},"angelone");
    } finally {
      if(session&&typeof session==="object"){session.jwtToken="";session.refreshToken="";session.feedToken="";}
      session=null;
    }
  }
  return Object.freeze({
    providerId:"angelone",
    async getHealth(){return {healthy:true,checkedAtMs:now()};},
    async getQuote(args){
      const exchangeTokens=args?.exchangeTokens;
      if(!exchangeTokens||typeof exchangeTokens!=="object"||Array.isArray(exchangeTokens)||Object.keys(exchangeTokens).length!==1)throw new TypeError("Exactly one Angel One exchange token group is required.");
      const exchange=required(Object.keys(exchangeTokens)[0],"exchange");
      const tokens=exchangeTokens[exchange];
      if(!Array.isArray(tokens)||tokens.length!==1)throw new TypeError("Exactly one Angel One native token is required.");
      const token=required(tokens[0],"Angel One native token");
      return request(args,"/rest/secure/angelbroking/market/v1/quote/",{mode:args.mode==="LTP"?"LTP":"FULL",exchangeTokens:{[exchange]:[token]}});
    },
    async getCandles(args){
      const exchange=required(args?.exchange,"exchange");
      const symboltoken=required(args?.symbolToken,"Angel One native token");
      const interval=angelInterval(args?.resolution);
      const fromdate=dateTime(args?.from,"fromdate"),todate=dateTime(args?.to,"todate");
      if(Date.parse(fromdate.replace(" ","T")+":00+05:30")>=Date.parse(todate.replace(" ","T")+":00+05:30")) throw new TypeError("Candle date range must be increasing.");
      return request(args,"/rest/secure/angelbroking/historical/v1/getCandleData",{exchange,symboltoken,interval,fromdate,todate});
    },
  });
}
module.exports={createFyersRestMarketDataClient,createAngelOneRestMarketDataClient,FYERS_BASE,ANGEL_BASE,angelInterval,safeInterval};

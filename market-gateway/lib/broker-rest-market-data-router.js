"use strict";

const express=require("express");
const {createFyersRestMarketDataClient,createAngelOneRestMarketDataClient}=require("./broker-rest-market-data-clients");

function createBrokerRestMarketDataRouter({auth,serviceDb,encryptionKey,fetchProvider,readProviderJson,env=process.env}={}){
  const router=express.Router();
  const fyers=env.FYERS_CLIENT_ID&&encryptionKey?createFyersRestMarketDataClient({
    serviceDb,encryptionKey,clientId:env.FYERS_CLIENT_ID,fetchProvider,readProviderJson
  }):null;
  const angel=env.ANGEL_ONE_SMARTAPI_KEY&&encryptionKey?createAngelOneRestMarketDataClient({
    serviceDb,encryptionKey,apiKey:env.ANGEL_ONE_SMARTAPI_KEY,
    clientLocalIp:env.ANGEL_ONE_CLIENT_LOCAL_IP,clientPublicIp:env.ANGEL_ONE_CLIENT_PUBLIC_IP,
    macAddress:env.ANGEL_ONE_MAC_ADDRESS,sourceId:env.ANGEL_ONE_SOURCE_ID||"WEB",
    fetchProvider,readProviderJson
  }):null;
  function sendError(res,error,provider){
    const status=Number.isInteger(error?.status)?error.status:(error instanceof TypeError?400:502);
    res.status(status).json({error:status<500?error.message:provider+" market-data request failed.",code:error?.code||provider+"_market_data_failed"});
  }
  async function invoke(req,res,provider,method,args){
    try{
      const {user}=await auth(req);
      const client=provider==="fyers"?fyers:angel;
      if(!client)return res.status(503).json({error:provider+" REST API configuration is incomplete.",code:provider+"_not_configured"});
      const result=await client[method]({...args,userId:user.id});
      res.set("Cache-Control","private, no-store").json({provider,source:"user_broker_session",data:result});
    }catch(error){sendError(res,error,provider);}
  }
  router.get("/fyers/market-data/quotes",(req,res)=>invoke(req,res,"fyers","getQuote",{symbol:String(req.query.symbol||"")}));
  router.get("/fyers/market-data/depth",(req,res)=>invoke(req,res,"fyers","getDepth",{symbol:String(req.query.symbol||"")}));
  router.get("/fyers/market-data/candles",(req,res)=>invoke(req,res,"fyers","getCandles",{
    symbol:String(req.query.symbol||""),resolution:String(req.query.resolution||""),
    from:String(req.query.from||""),to:String(req.query.to||"")
  }));
  router.post("/angel-one/market-data/quotes",(req,res)=>invoke(req,res,"angelone","getQuote",{
    mode:req.body?.mode==="LTP"?"LTP":"FULL",exchangeTokens:req.body?.exchangeTokens
  }));
  router.post("/angel-one/market-data/candles",(req,res)=>invoke(req,res,"angelone","getCandles",{
    exchange:String(req.body?.exchange||""),symbolToken:String(req.body?.symbolToken||""),
    resolution:String(req.body?.resolution||""),from:String(req.body?.from||""),to:String(req.body?.to||"")
  }));
  return router;
}
module.exports={createBrokerRestMarketDataRouter};

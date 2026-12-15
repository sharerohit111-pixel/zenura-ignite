"use strict";
// Pure equity paper-fill calculation. This module does not submit real orders.
// Caller must authenticate the B&B user, obtain the S-TRADE quote server-side,
// verify the exchange session and commit the result atomically in the B&B DB.
function fail(code){throw Object.assign(new Error(code),{code});}
const safe=(n)=>Number.isSafeInteger(n)&&n>=0;
const symbolRE=/^(NSE_EQ|BSE_EQ)\|[A-Z]{2}[A-Z0-9]{10}$/;
function calculatePaperFill({account,position,order,quote,session,now=Date.now()}){
 if(!account||!safe(account.cashPaise)||!Number.isSafeInteger(account.version)||account.version<0)fail("invalid_account");
 if(!order||typeof order.id!=="string"||!/^[A-Za-z0-9_-]{16,80}$/.test(order.id)||!symbolRE.test(order.symbol||"")||!["BUY","SELL"].includes(order.side)||!["MARKET","LIMIT"].includes(order.type)||!Number.isSafeInteger(order.quantity)||order.quantity<1||order.quantity>100000)fail("invalid_order");
 if(order.type==="LIMIT"&&(!safe(order.limitPaise)||order.limitPaise<1))fail("invalid_limit");
 if(!session||session.verified!==true||session.open!==true||session.exchange!==order.symbol.split("_")[0]||!Number.isSafeInteger(session.validUntilMs)||session.validUntilMs<now)fail("market_closed_or_unverified");
 if(!quote||quote.source!=="S-TRADE"||quote.symbol!==order.symbol||!safe(quote.pricePaise)||quote.pricePaise<1||!Number.isSafeInteger(quote.tradeTime)||quote.tradeTime>now+1000||now-quote.tradeTime>15000)fail("fresh_quote_required");
 const old=position||{symbol:order.symbol,quantity:0,costPaise:0};
 if(old.symbol!==order.symbol||!safe(old.quantity)||!safe(old.costPaise)||(!old.quantity&&old.costPaise!==0))fail("invalid_position");
 const quantity=order.quantity,price=quote.pricePaise,value=quantity*price;
 if(!safe(value)||!safe(account.version+1))fail("amount_overflow");
 if(order.type==="LIMIT"&&(order.side==="BUY"?price>order.limitPaise:price<order.limitPaise))return {state:"PENDING",orderId:order.id};
 let cash=account.cashPaise,qty=old.quantity,cost=old.costPaise,realized=0;
 if(order.side==="BUY"){if(cash<value)fail("insufficient_virtual_cash");cash-=value;qty+=quantity;cost+=value;}
 else{if(qty<quantity)fail("insufficient_holdings");const removed=quantity===qty?cost:Number(BigInt(cost)*BigInt(quantity)/BigInt(qty));cash+=value;qty-=quantity;cost-=removed;realized=value-removed;}
 if(![cash,qty,cost].every(safe)||!Number.isSafeInteger(realized))fail("amount_overflow");
 return {state:"FILLED",orderId:order.id,expectedAccountVersion:account.version,account:{cashPaise:cash,version:account.version+1},position:{symbol:order.symbol,quantity:qty,costPaise:cost},fill:{side:order.side,quantity,pricePaise:price,notionalPaise:value,realizedPaise:realized,quoteTime:quote.tradeTime,filledAt:now,source:"S-TRADE",virtual:true}};
}
// Atomic store contract: UNIQUE(user_id,order_id) and account version check.
// Do not use this module without a transactional store and server-side auth.
module.exports={calculatePaperFill};

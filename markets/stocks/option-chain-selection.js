(function(root){
  "use strict";
  function normalize(value){return String(value??"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
  function findBestUnderlying(rows,term){
    const query=normalize(term);
    if(!query||!Array.isArray(rows))return null;
    const eligible=rows.filter(item=>item&&["NSE_INDEX","BSE_INDEX","NSE_EQ","BSE_EQ"].includes(item.segment));
    const ranked=eligible.map(item=>{
      const names=[item.trading_symbol,item.name,item.underlying_symbol].map(normalize).filter(Boolean);
      let score=Infinity;
      for(const name of names){
        if(name===query)score=Math.min(score,0);
        else if(name.startsWith(query))score=Math.min(score,1);
        else if(name.includes(query))score=Math.min(score,2);
      }
      return {item,score,symbolLength:normalize(item.trading_symbol||item.name).length,
        exchangeRank:item.segment==="NSE_INDEX"||item.segment==="NSE_EQ"?0:1};
    }).filter(entry=>Number.isFinite(entry.score));
    ranked.sort((a,b)=>a.score-b.score||a.exchangeRank-b.exchangeRank||
      a.symbolLength-b.symbolLength||String(a.item.trading_symbol||a.item.name||"").localeCompare(String(b.item.trading_symbol||b.item.name||"")));
    return ranked[0]?.item||null;
  }
  const api=Object.freeze({normalize,findBestUnderlying});
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  root.ZENURA_OPTION_CHAIN_SELECTION=api;
})(typeof window!=="undefined"?window:globalThis);

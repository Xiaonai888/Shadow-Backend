export function createRecoveryMarket({fetcher=fetch,clock=Date.now}={}){
 const cache=new Map();let pending;
 return async symbol=>{
  if(typeof symbol!=='string'||!/^[A-Z0-9]{2,20}$/.test(symbol))throw Error('INVALID_SYMBOL');
  const now=clock(),hit=cache.get(symbol);if(hit&&now>=hit.at&&now-hit.at<900000)return {...hit.market};
  if(pending)throw Error('MARKET_BUSY');
  pending=true;try{
   const r=await fetcher('https://testnet.binance.vision/api/v3/exchangeInfo?'+new URLSearchParams({symbol}),{redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!r.ok)throw Error('MARKET_UNAVAILABLE');const v=await r.json();const s=v.symbols?.[0];
   if(v.symbols?.length!==1||s?.symbol!==symbol||! /^[A-Z0-9]{1,20}$/.test(s.baseAsset)||! /^[A-Z0-9]{1,20}$/.test(s.quoteAsset)||s.baseAsset===s.quoteAsset||s.baseAsset+s.quoteAsset!==symbol)throw Error('MARKET_MISMATCH');
   const market={base:s.baseAsset,quote:s.quoteAsset};if(cache.size>=20)cache.delete(cache.keys().next().value);cache.set(symbol,{at:clock(),market});return {...market};
  }finally{pending=false;}
 };
}

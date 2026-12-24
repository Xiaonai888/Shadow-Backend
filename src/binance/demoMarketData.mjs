import {units} from './demoRiskPolicy.mjs';
const base='https://testnet.binance.vision';
export function createDemoMarketData({fetcher=fetch,clock=Date.now}={}){
 const cache=new Map();let busy=false;
 async function get(path,symbol){const r=await fetcher(base+path+'?'+new URLSearchParams({symbol}),{redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('MARKET_UNAVAILABLE');return r.json();}
 return async symbol=>{if(!/^[A-Z0-9]{5,20}$/.test(symbol)||busy)throw Error('MARKET_BLOCKED');busy=true;try{
 let hit=cache.get(symbol);const now=clock();if(!hit||now<hit.at||now-hit.at>=900000){const v=await get('/api/v3/exchangeInfo',symbol);const s=v.symbols?.[0];if(v.symbols?.length!==1||s.symbol!==symbol||s.status!=='TRADING'||s.isSpotTradingAllowed!==true||!s.orderTypes?.includes('MARKET')||s.baseAsset+s.quoteAsset!==symbol)throw Error('MARKET_INVALID');
 const lot=s.filters.find(f=>f.filterType==='LOT_SIZE'),m=s.filters.find(f=>f.filterType==='MARKET_LOT_SIZE'),n=s.filters.find(f=>f.filterType==='NOTIONAL')??s.filters.find(f=>f.filterType==='MIN_NOTIONAL');if(!lot||!m||!n||n.filterType==='NOTIONAL'&&n.applyMaxToMarket===true)throw Error('FILTER_UNSUPPORTED');
 // Conservative: require compatible steps, use stricter bounds.
 const step=units(m.stepSize)>units(lot.stepSize)?m.stepSize:lot.stepSize;const other=units(m.stepSize)>units(lot.stepSize)?units(lot.stepSize):units(m.stepSize);if(units(step)<=0n||other>0n&&units(step)%other!==0n)throw Error('STEP_UNSUPPORTED');
 const minQty=units(m.minQty)>units(lot.minQty)?m.minQty:lot.minQty;const maxQty=units(m.maxQty)>0n&&units(m.maxQty)<units(lot.maxQty)?m.maxQty:lot.maxQty;units(n.minNotional);hit={at:clock(),rules:{base:s.baseAsset,quote:s.quoteAsset,step,minQty,maxQty,minNotional:n.minNotional}};if(cache.size>=20)cache.delete(cache.keys().next().value);cache.set(symbol,hit);}
 // Binance Spot Testnet bookTicker has no exchange event timestamp. Capture
 // ONLY the local server request/receive interval, not an exchange event time.
 const quoteRequestedAt=clock();
 if(!Number.isSafeInteger(quoteRequestedAt)||quoteRequestedAt<0)throw Error('INVALID_CLOCK');
 const p=await get('/api/v3/ticker/bookTicker',symbol);
 const quoteReceivedAt=clock();
 if(!Number.isSafeInteger(quoteReceivedAt)||quoteReceivedAt<quoteRequestedAt||
    quoteReceivedAt-quoteRequestedAt>2000)throw Error('QUOTE_REQUEST_STALE');
 if(p?.symbol!==symbol||units(p.bidPrice)<=0n||units(p.askPrice)<units(p.bidPrice))throw Error('PRICE_INVALID');
 return {...hit.rules,symbol,bid:p.bidPrice,ask:p.askPrice,at:quoteReceivedAt,
   quoteRequestedAt,quoteReceivedAt,quoteSource:'TESTNET_BOOK_TICKER',
   quoteTimestampBasis:'SERVER_RECEIVE'};
 }finally{busy=false;}};
}

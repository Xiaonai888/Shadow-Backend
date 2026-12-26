// Manual read-only integration probe. No credentials, orders, DB or scheduler.
import { pathToFileURL } from 'node:url';
import { createMarketDataAdapter } from '../src/binance/decisionEngine/market/marketDataAdapter.mjs';
import { MarketState } from '../src/binance/decisionEngine/market/marketState.mjs';

export async function verifySpotTestnetMarket({fetcher=globalThis.fetch,clock=Date.now}={}) {
  if(typeof fetcher!=='function'||typeof clock!=='function')throw Error('INVALID_PROBE_DEPENDENCIES');
  const symbol='BTCUSDT', interval='1h', limit=50;
  let requests=0, stage='INITIALIZE', httpStatus=null, failure=null;
  const adapter=createMarketDataAdapter({clock,fetcher:async(url,options)=>{
    const target=new URL(url);
    const expected=requests===0?'/api/v3/klines':'/api/v3/ticker/bookTicker';
    if(requests>=2||target.origin!=='https://testnet.binance.vision'||
      target.pathname!==expected||options?.method!=='GET'||options.redirect!=='error'||
      target.searchParams.get('symbol')!==symbol)throw Error('UNEXPECTED_MARKET_REQUEST');
    stage=requests===0?'CANDLES':'BOOK_QUOTE';
    requests++; httpStatus=null;
    let response;
    try { response=await fetcher(url,options); }
    catch(error){failure=['TimeoutError','AbortError'].includes(error?.name)?'REQUEST_TIMEOUT_OR_ABORT':'NETWORK_ERROR';throw Error(failure);}
    httpStatus=Number.isInteger(response?.status)?response.status:null;
    if(response?.ok!==true){
      failure=httpStatus===451?'HTTP_451_REGION_RESTRICTED':httpStatus===403?'HTTP_403_ACCESS_DENIED':httpStatus===429||httpStatus===418?'RATE_LIMITED':httpStatus>=500?'UPSTREAM_ERROR':'HTTP_REJECTED';
    }
    return response;
  }});
  const market=new MarketState({symbols:[symbol],limit:300,maxAgeMs:15000,maxFutureMs:0});
  const generation=market.connect();
  try {
    const packet=await adapter.load({symbol,interval,limit});
    stage='PACKET_VALIDATION';
    if(requests!==2||packet?.researchOnly!==true||packet.executionAllowed!==false||
      packet.symbol!==symbol||packet.interval!==interval||packet.candles?.length!==limit)
      throw Error('INCOMPLETE_MARKET_PACKET');
    stage='MARKET_READINESS';
    const nowMs=clock();
    for(const candle of packet.candles)market.candle(generation,candle,nowMs);
    market.quote(generation,packet.quote,nowMs);
    const ready=market.readiness({symbol,interval,nowMs,minCandles:limit});
    if(ready?.ok!==true||ready.candles.length!==limit)throw Error('MARKET_NOT_READY');
    return Object.freeze({status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol,interval,
      candles:ready.candles.length,requests,researchOnly:true,executionAllowed:false,
      exchangeEventVerified:false});
  } catch {
    const reason=failure??({CANDLES:'CANDLE_DATA_OR_TIMING_INVALID',BOOK_QUOTE:'QUOTE_DATA_OR_TIMING_INVALID',PACKET_VALIDATION:'INCOMPLETE_MARKET_PACKET',MARKET_READINESS:'MARKET_NOT_READY'}[stage]??'PROBE_FAILED');
    const error=Error('PUBLIC_TESTNET_MARKET_CHECK_FAILED');
    error.diagnostics=Object.freeze({status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',stage,reason,httpStatus,requests,researchOnly:true,executionAllowed:false});
    throw error;
  } finally {market.disconnect();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try {console.log(JSON.stringify(await verifySpotTestnetMarket()));}
  catch(error){
    console.error(JSON.stringify(error?.diagnostics??{status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'PROBE_INITIALIZATION_FAILED',executionAllowed:false}));
    process.exitCode=1;
  }
}

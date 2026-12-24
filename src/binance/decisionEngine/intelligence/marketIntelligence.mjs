import {marketFeatures} from './marketFeatures.mjs';
import {classifyRegime} from './regime.mjs';
import {quoteQuality} from './liquidity.mjs';
// Read-only analysis; never grants permission to submit an order.
export function analyzeMarket({market,symbol,interval,nowMs,config}){
 const base={symbol,interval,nowMs,executionAllowed:false};
 try{
 const ready=market.readiness({symbol,interval,nowMs,minCandles:50});
 if(!ready.ok)return {...base,status:'WAIT',reason:ready.reason};
 const features=marketFeatures({candles:ready.candles,symbol,interval,nowMs});
 if(!features.ok)return {...base,status:'WAIT',reason:features.reason};
 const regime=classifyRegime(features,config);
 const quote=quoteQuality({quote:ready.quote,symbol,nowMs,maxAgeMs:config.maxAgeMs,maxSpreadBps:config.maxSpreadBps});
 return {...base,status:quote.ok&&regime.regime!=='UNKNOWN'?'ANALYZED':'WAIT',reason:quote.ok?regime.reason??'RESEARCH_ONLY':quote.reason,features,regime,quote};
 }catch{return {...base,status:'WAIT',reason:'ANALYSIS_INPUT_INVALID'};}
}

import {amount,symbolOf} from '../market/marketTypes.mjs';
import {checkFreshness} from '../core/freshness.mjs';
export function quoteQuality({quote,symbol,nowMs,maxAgeMs,maxSpreadBps}){
 symbolOf(symbol);if(!Number.isFinite(maxSpreadBps)||maxSpreadBps<0)throw new Error('INVALID_SPREAD_LIMIT');
 if(!quote||quote.symbol!==symbol)return {ok:false,reason:'QUOTE_MISMATCH'};
 const fresh=checkFreshness({eventMs:quote.eventMs,nowMs,maxAgeMs,maxFutureMs:0});if(!fresh.ok)return fresh;
 const bid=amount(quote.bid),ask=amount(quote.ask);if(bid>ask)return {ok:false,reason:'CROSSED_QUOTE'};
 const spreadBps=Number(ask-bid)/Number(ask+bid)*20000;
 if(!Number.isFinite(spreadBps))return {ok:false,reason:'INVALID_SPREAD'};
 return {ok:spreadBps<=maxSpreadBps,reason:spreadBps<=maxSpreadBps?'SPREAD_ACCEPTABLE':'SPREAD_TOO_WIDE',spreadBps,ageMs:fresh.ageMs,depthVerified:false};
}

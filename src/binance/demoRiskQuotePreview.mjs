import {riskUnits} from './demoRiskPolicyValidation.mjs';
const S=10n**16n;
export function previewRiskQuote(symbol,market,now=Date.now()){
 if(!/^[A-Z0-9]{2,16}USDT$/.test(symbol)||market?.symbol!==symbol||market.quoteSource!=='TESTNET_BOOK_TICKER'||!Number.isSafeInteger(market.at)||market.at>now||now-market.at>15000)throw Error('QUOTE_UNAVAILABLE');
 const ask=riskUnits(market.ask),bid=riskUnits(market.bid);
 if(bid<=0n||ask<bid)throw Error('INVALID_BOOK');
 const n=(ask*105n+99n)/100n;
 return Object.freeze({symbol,observedAt:market.at,upperPrice:`${n/S}.${String(n%S).padStart(16,'0')}`,complete:false,executionAllowed:false});
}

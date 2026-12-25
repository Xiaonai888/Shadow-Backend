import {aggregateDemoRiskEvidence} from './demoRiskEvidenceAggregate.mjs';
import {riskUnits} from './demoRiskPolicyValidation.mjs';

// The optional quote is an internal server-side snapshot from final review.
// Standalone callers retain the existing one-argument interface.
export function createDemoRiskPortfolioProvider({accountEvidenceFor,marketFor,clock=Date.now}){
 return async (intent,sharedMarket)=>{
  const market=sharedMarket===undefined?await marketFor(intent.symbol):sharedMarket;
  function validateQuote(now){
   if(!Number.isSafeInteger(now)||now<0||market?.symbol!==intent.symbol||
      !Number.isSafeInteger(market.at)||market.at<0||market.at>now||
      now-market.at>15000||riskUnits(market.ask)<=0n)throw Error('QUOTE_INVALID');
  }
  validateQuote(clock());
  const raw=await accountEvidenceFor(intent.accountId);
  const now=clock();
  validateQuote(now);
  return Object.freeze({
   ...aggregateDemoRiskEvidence(raw,intent,now),
   at:Math.min(raw.at,market.at),
   ask:market.ask
  });
 };
}

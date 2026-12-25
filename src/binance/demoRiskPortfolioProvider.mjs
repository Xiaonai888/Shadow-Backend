import {aggregateDemoRiskEvidence} from './demoRiskEvidenceAggregate.mjs';
import {riskUnits} from './demoRiskPolicyValidation.mjs';
export function createDemoRiskPortfolioProvider({accountEvidenceFor,marketFor,clock=Date.now}){
 return async intent=>{const [raw,market]=await Promise.all([accountEvidenceFor(intent.accountId),marketFor(intent.symbol)]);const now=clock();if(market?.symbol!==intent.symbol||!Number.isSafeInteger(market.at)||market.at>now||now-market.at>15000||riskUnits(market.ask)<=0n)throw Error('QUOTE_INVALID');return Object.freeze({...aggregateDemoRiskEvidence(raw,intent,now),at:Math.min(raw.at,market.at),ask:market.ask});};
}

import {riskUnits,validateDemoRiskPolicy} from './demoRiskPolicyValidation.mjs';
// Read-only pre-submit check. Never releases reservations or authorizes execution.
export function checkDemoRiskReservationReview(intent,state,policy,now=Date.now()){
 try{return validateDemoRiskPolicy(policy)&&policy.symbols.includes(intent.symbol)&&state?.accountId===intent.accountId&&state.symbol===intent.symbol&&state.reservationId===intent.id&&typeof intent.id==='string'&&intent.id.length>0&&state.mode==='SPOT_DEMO'&&state.enabled===true&&state.pending===true&&state.complete===true&&Number.isSafeInteger(state.at)&&state.at<=now&&now-state.at<=15000&&riskUnits(state.portfolioIncludingReservationQuote)<=riskUnits(policy.maxPortfolioQuote)&&riskUnits(state.reservedOrderQuote)>0n&&riskUnits(state.reservedOrderQuote)<=riskUnits(policy.maxOrderQuote);}catch{return false;}
}

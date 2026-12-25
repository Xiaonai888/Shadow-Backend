import {riskUnits,validateDemoRiskPolicy} from './demoRiskPolicyValidation.mjs';
const SCALE=10n**16n;
// Evidence must originate from a trusted, account-wide durable snapshot.
export function checkDemoPortfolioRisk(intent,evidence,policy,now=Date.now()){
 try{
 if(!validateDemoRiskPolicy(policy)||!policy.symbols.includes(intent.symbol)||evidence?.accountId!==intent.accountId||evidence.complete!==true||evidence.mode!=='SPOT_DEMO'||!Number.isSafeInteger(evidence.at)||evidence.at>now||now-evidence.at>15000)return false;
 const exposure=riskUnits(evidence.exposureQuote), pending=riskUnits(evidence.pendingBuyQuote), cap=riskUnits(policy.maxPortfolioQuote);
 const qty=riskUnits(intent.quantity), price=riskUnits(evidence.ask);
 if(qty<=0n||price<=0n||evidence.symbol!==intent.symbol)return false;
 if(intent.side==='SELL')return true; // Existing ownership and stop gates remain mandatory.
 return intent.side==='BUY' && (exposure+pending)*SCALE+qty*price<=cap*SCALE;
 }catch{return false;}
}

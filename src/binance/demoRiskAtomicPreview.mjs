import {riskUnits} from './demoRiskPolicyValidation.mjs';
export function previewAtomicRisk({exposureQuote,reservedQuote,maxPortfolioQuote,maxOrderQuote}){
 try{const e=riskUnits(exposureQuote),r=riskUnits(reservedQuote),p=riskUnits(maxPortfolioQuote),o=riskUnits(maxOrderQuote);return {withinLimits:r>0n&&r<=o&&e+r<=p,executionAllowed:false};}catch{return {withinLimits:false,executionAllowed:false};}
}

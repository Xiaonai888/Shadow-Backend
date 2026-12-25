import {checkDemoPortfolioRisk} from './demoPortfolioRisk.mjs';
import {checkDemoRiskFilters} from './demoRiskFilterValidation.mjs';
// Read-only review; never authorizes exchange submission or replaces atomic reservation.
export function createDemoRiskFinalReview({policyFor,portfolioFor,marketFor,stateFor,clock=Date.now}){
 return async intent=>{
 try{
 const [policy,portfolio,market,state]=await Promise.all([policyFor(intent.accountId),portfolioFor(intent),marketFor(intent.symbol),stateFor(intent.accountId,intent.symbol)]);
 const now=clock();
 if(state?.accountId!==intent.accountId||state.symbol!==intent.symbol||state.enabled!==true||state.pending!==false||!Number.isSafeInteger(state.at)||state.at>now||now-state.at>15000)return false;
 const {decimal18}=await import('./demoRiskState.mjs');
 if(decimal18(state.maxDailyLoss)<=0n||decimal18(state.dailyPnl)<=-decimal18(state.maxDailyLoss))return false;
 if(!Number.isSafeInteger(market.at)||market.at>now||now-market.at>15000||portfolio.ask!==market.ask)return false;
 return checkDemoRiskFilters(intent,market)&&checkDemoPortfolioRisk(intent,portfolio,policy,now);
 }catch{return false;}
 };
}

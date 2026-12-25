import {checkDemoPortfolioRisk} from './demoPortfolioRisk.mjs';
import {checkDemoRiskFilters} from './demoRiskFilterValidation.mjs';
import {decimal18} from './demoRiskState.mjs';

// Read-only review; never authorizes exchange submission or replaces atomic reservation.
export function createDemoRiskFinalReview({policyFor,portfolioFor,marketFor,stateFor,clock=Date.now}){
 return async intent=>{
  try{
   // marketFor is single-flight. Use ONE server quote for both filters and
   // portfolio valuation instead of racing a second request from portfolioFor.
   const [policy,market,state]=await Promise.all([
    policyFor(intent.accountId),
    marketFor(intent.symbol),
    stateFor(intent.accountId,intent.symbol)
   ]);
   if(!checkDemoRiskFilters(intent,market))return false;
   const quote=Object.freeze({...market});
   const portfolio=await portfolioFor(intent,quote);
   // Evaluate freshness after ALL asynchronous reads, not before them.
   const now=clock();
   if(!Number.isSafeInteger(now)||now<0||
      state?.accountId!==intent.accountId||state.symbol!==intent.symbol||
      state.enabled!==true||state.pending!==false||!Number.isSafeInteger(state.at)||
      state.at<0||state.at>now||now-state.at>15000)return false;
   if(decimal18(state.maxDailyLoss)<=0n||decimal18(state.dailyPnl)<=-decimal18(state.maxDailyLoss))return false;
   if(!Number.isSafeInteger(quote.at)||quote.at<0||quote.at>now||
      now-quote.at>15000||portfolio?.ask!==quote.ask)return false;
   return checkDemoPortfolioRisk(intent,portfolio,policy,now);
  }catch{return false;}
 };
}

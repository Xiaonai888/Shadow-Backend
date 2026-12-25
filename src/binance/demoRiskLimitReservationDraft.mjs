import {units,limitBuyBound} from './demoRiskLimitBound.mjs';
import {reviewLimitBudget} from './demoRiskLimitBudget.mjs';
// Explicit offline draft only; no RPC or order submission.
export function buildLimitReservationDraft(intent,plan,budget){
 try{
 if(intent?.side!=='BUY'||!/^shd_[a-f0-9]{32}$/.test(intent.id??'')||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(intent.accountId??'')||!/^[A-Z0-9]{2,16}USDT$/.test(intent.symbol??'')||plan?.symbol!==intent.symbol||plan?.ok!==true||plan.researchOnly!==true||plan.executionAllowed!==false)throw Error('INVALID_SCOPE');
 const q=units(intent.quantity),p=units(plan.entryPrice),s=units(plan.stopPrice),t=units(plan.takeProfitPrice);
 if(q<=0n||q!==units(plan.quantity)||s<=0n||s>=p||t<=p)throw Error('INVALID_PLAN');
 const review=reviewLimitBudget({...budget,quantity:intent.quantity,limitPrice:plan.entryPrice});
 if(!review.withinBudget)throw Error('BUDGET_DENIED');
 return Object.freeze({status:'DRAFT_ONLY',accountId:intent.accountId,id:intent.id,symbol:intent.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:intent.quantity,price:plan.entryPrice,stopPrice:plan.stopPrice,targetPrice:plan.takeProfitPrice,notional:limitBuyBound({quantity:intent.quantity,limitPrice:plan.entryPrice}),reservedQuote:review.orderQuote,executionAllowed:false});
 }catch{return Object.freeze({status:'DENIED',executionAllowed:false});}
}

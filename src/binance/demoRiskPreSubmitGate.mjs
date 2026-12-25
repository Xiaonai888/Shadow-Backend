import {checkDemoRiskReservationReview} from './demoRiskReservationReview.mjs';
import {decimal18} from './demoRiskState.mjs';
export function createDemoRiskPreSubmitGate({enabled=()=>false,policyFor,reservedEvidenceFor,stateFor,clock=Date.now}){
 return async intent=>{
 try{
 if(enabled()!==true)return false;
 const [policy,evidence,state]=await Promise.all([policyFor(intent.accountId),reservedEvidenceFor(intent),stateFor(intent.accountId,intent.symbol)]);
 const now=clock();
 return enabled()===true&&state?.accountId===intent.accountId&&state.symbol===intent.symbol&&state.enabled===true&&state.pending===true&&Number.isSafeInteger(state.at)&&state.at<=now&&now-state.at<=15000&&decimal18(state.maxDailyLoss)>0n&&decimal18(state.dailyPnl)>-decimal18(state.maxDailyLoss)&&checkDemoRiskReservationReview(intent,evidence,policy,now);
 }catch{return false;}
 };
}

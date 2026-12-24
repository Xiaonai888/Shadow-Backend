import { decisionIdentity } from './decisionIdentity.mjs';
// Research results cannot authorize orders. No runtime.run call is permitted here.
export function runtimePreview({decision,accountId,nowMs}={}) {
 const deny=status=>Object.freeze({status,executionAllowed:false});
 if(decision?.action!=='RESEARCH_CANDIDATE'||decision.researchOnly!==true||decision.executionAllowed!==false)return deny('NO_CANDIDATE');
 try {
 const p=decision.protectivePlan;
 const step={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000}[decision.interval];
 if(!step||!Number.isSafeInteger(nowMs)||nowMs<0||decision.candleCloseMs!==Math.floor(nowMs/step)*step-1)return deny('STALE_CANDLE');
 if(p?.ok!==true||p.researchOnly!==true||p.executionAllowed!==false||p.symbol!==decision.symbol||p.interval!==decision.interval)return deny('PLAN_MISMATCH');
 const decisionId=decisionIdentity({...decision,accountId});
 return Object.freeze({status:'PROTECTION_NOT_ARMED',decisionId,accountId:accountId.toLowerCase(),symbol:decision.symbol,executionAllowed:false});
 }catch{return deny('INVALID_SCOPE');}
}

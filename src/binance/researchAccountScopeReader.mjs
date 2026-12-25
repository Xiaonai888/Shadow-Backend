import { normalizeResearchAccountId, normalizeResearchAccountSnapshot, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { prepareResearchBatch } from './decisionEngine/runtime/preparedResearchBatch.mjs';
import { normalizeResearchPreviewPolicy, sameResearchPreviewPolicy } from './researchPreviewPolicy.mjs';

/** Bridge Batch 06 evidence to Batch 05's exact readScope contract.
 * The immutable policy is read before expensive account I/O and rechecked
 * afterwards. Never synthesize stop controls, capital, fees, or entry prices.
 */
export function createResearchAccountScopeReader({accountId,evidenceReader,policyFor,enabled=()=>false,clock=Date.now}={}){
  const id=normalizeResearchAccountId(accountId);
  if(typeof evidenceReader?.read!=='function'||![policyFor,enabled,clock].every(f=>typeof f==='function'))
    throw Error('INVALID_SCOPE_READER');
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  function readPolicy(nowMs){
    const p=policyFor(Object.freeze({accountId:id,nowMs}));
    if(p&&typeof p.then==='function'){
      if(p instanceof Promise)p.catch(()=>{});
      throw Error('ASYNC_POLICY_FORBIDDEN');
    }
    return normalizeResearchPreviewPolicy({expectedAccountId:id,policy:p,nowMs});
  }
  let busy=false;
  return async function readScope(request){
    if(busy||!active()||normalizeResearchAccountId(request?.accountId)!==id)
      throw Error('SCOPE_UNAVAILABLE');
    busy=true;
    try{
      const start=clock();
      const before=readPolicy(start);
      if(!active())throw Error('RESEARCH_DISABLED');
      const evidence=await evidenceReader.read({accountId:id});
      const nowMs=clock();
      if(!active()||!isResearchObservationFresh(start,nowMs)||
         evidence?.status!=='ACCOUNT_EVIDENCE_READY'||evidence.accountId!==id||
         evidence.databaseEnabled!==true||evidence.pending!==false||
         evidence.dailyLossBasis!=='UTC_REALIZED_NET_BOT_LEDGER'||
         evidence.exchangeEventVerified!==false||evidence.researchOnly!==true||
         evidence.executionAllowed!==false||!isResearchObservationFresh(evidence.controlsAt,nowMs))
        throw Error('ACCOUNT_EVIDENCE_UNAVAILABLE');
      const account=normalizeResearchAccountSnapshot({accountId:id,account:evidence.account,nowMs});
      const after=readPolicy(nowMs);
      if(!active()||!sameResearchPreviewPolicy(before,after)||
         !isResearchObservationFresh(before.controlsAt,nowMs))
        throw Error('POLICY_CHANGED');
      const result=Object.freeze({accountId:id,account,
        controlsAt:Math.min(before.controlsAt,after.controlsAt,evidence.controlsAt),
        batch:after.batch,riskConfig:after.riskConfig,protectivePlans:after.protectivePlans});
      // Use the existing exact acceptance boundary before returning the source.
      prepareResearchBatch({expectedAccountId:id,source:result,nowMs});
      return result;
    }catch{throw Error('RESEARCH_SCOPE_UNAVAILABLE');}
    finally{busy=false;}
  };
}

import { normalizeResearchPreviewPolicy } from './researchPreviewPolicy.mjs';
import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
// Server-only ingress for independently observed controls; never restamp a policy.
export function createDemoTrustedPolicySnapshot({accountId,clock=Date.now}={}) {
 const id=normalizeResearchAccountId(accountId); let current=null, watermark=-1, closed=false;
 function revoke(){current=null; const n=clock(); if(Number.isSafeInteger(n))watermark=Math.max(watermark,n);}
 return Object.freeze({
  publish(policy){if(closed)return false;try{const p=normalizeResearchPreviewPolicy({expectedAccountId:id,policy,nowMs:clock()});if(p.controlsAt<=watermark)throw Error('REPLAY');current=p;watermark=p.controlsAt;return true;}catch{revoke();return false;}},
  policyFor(scope){try{if(closed||normalizeResearchAccountId(scope?.accountId)!==id||!current)throw Error('UNAVAILABLE');return normalizeResearchPreviewPolicy({expectedAccountId:id,policy:current,nowMs:clock()});}catch{throw Error('TRUSTED_POLICY_UNAVAILABLE');}},
  revoke, close(){closed=true;revoke();}
 });
}

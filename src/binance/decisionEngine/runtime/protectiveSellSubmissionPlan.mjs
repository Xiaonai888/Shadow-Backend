import {protectiveSellDispatchProof} from './protectiveSellDispatchProof.mjs';
// Pure plan: never a submission permit.
export function protectiveSellSubmissionPlan(input){
 const p=protectiveSellDispatchProof(input);
 if(!p)return null;
 return Object.freeze({id:p.exitId,symbol:p.symbol,side:'SELL',quantity:p.quantity});
}

import {execute,LibraryError,uuid} from './database.js';
export function createRecoveryStore(db){
 return Object.freeze({async reconcile(id,input){
  id=uuid(id);
  if(!input||Object.keys(input).sort().join(',')!=='confirmed,outcome,providerId'||input.confirmed!==true||!['PUBLISHED','FAILED'].includes(input.outcome)||(input.outcome==='PUBLISHED'?(typeof input.providerId!=='string'||input.providerId.length>100||!/^\d+(?:_\d+)?$/.test(input.providerId)):input.providerId!==null))throw new LibraryError('AIC_INVALID_RECONCILIATION',400);
  const result=await execute(db.rpc('shadow_aic_reconcile_v1',{p_id:id,p_outcome:input.outcome,p_provider_id:input.providerId}));
  if(result!==true)throw new LibraryError('AIC_NOT_FOUND_OR_STALE',409);
  return {reconciled:true};
 },async recover(){const n=await execute(db.rpc('shadow_aic_recover_v1'));if(!Number.isInteger(n)||n<0||n>20)throw new LibraryError('AIC_RECOVERY_INVALID');return n;}});
}

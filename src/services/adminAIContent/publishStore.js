import {execute,uuid,LibraryError} from './database.js';
export function createPublishStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AIC_PUBLISH_DB_REQUIRED');
 return Object.freeze({async claim(){const rows=await execute(db.rpc('shadow_aic_publish_claim_v1'));if(!Array.isArray(rows)||rows.length>1)throw new LibraryError('AIC_INVALID_CLAIM');return rows[0]??null;},async finish(id,attempt,outcome,providerId,errorCode=null){if(!['PUBLISHED','FAILED','UNKNOWN'].includes(outcome))throw new LibraryError('AIC_INVALID_OUTCOME');const ok=await execute(db.rpc('shadow_aic_publish_finish_v2',{p_id:uuid(id),p_attempt:uuid(attempt),p_outcome:outcome,p_provider_id:providerId,p_error_code:errorCode}));if(ok!==true)throw new LibraryError('AIC_PUBLISH_FINISH_CONFLICT');}});
}

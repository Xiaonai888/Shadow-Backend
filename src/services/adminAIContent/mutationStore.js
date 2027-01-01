import {execute,LibraryError} from './database.js';
import {validateMutation} from './mutationValidation.js';
export function createMutationStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AIC_RPC_REQUIRED');
 async function mutate(action,input){const args=validateMutation(action,input);const r=await execute(db.rpc('shadow_aic_mutate_v1',args));
 if(r?.ok===false&&r.code==='AIC_NOT_FOUND_OR_STALE')throw new LibraryError(r.code,409);
 if(r?.ok!==true||r.item?.id!==args.p_id||r.item?.revision!==args.p_revision+1||(action==='archive'&&r.item.status!=='ARCHIVED'))throw new LibraryError('AIC_DATABASE_UNAVAILABLE');
 return r.item;
 }
 return Object.freeze({edit:input=>mutate('edit',input),archive:input=>mutate('archive',input)});
}

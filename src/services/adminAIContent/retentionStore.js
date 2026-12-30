import {execute,LibraryError} from './database.js';
export function createRetentionStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AIC_RPC_REQUIRED');
 return Object.freeze({async archiveExpired(limit=50){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new LibraryError('AIC_INVALID_LIMIT',400);
 const n=await execute(db.rpc('shadow_aic_archive_expired_v1',{p_limit:limit}));
 if(!Number.isInteger(n)||n<0||n>limit)throw new LibraryError('AIC_DATABASE_UNAVAILABLE');return n;
 }});
}

import {execute,LibraryError} from './database.js';
export function createRecoveryStore(db){
 return Object.freeze({async recover(){const n=await execute(db.rpc('shadow_aic_recover_v1'));if(!Number.isInteger(n)||n<0||n>20)throw new LibraryError('AIC_RECOVERY_INVALID');return n;}});
}

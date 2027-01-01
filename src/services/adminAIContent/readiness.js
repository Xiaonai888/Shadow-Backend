import {execute} from './database.js';

const STAGE3_WORKERS=Object.freeze([
  'ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED',
  'ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED',
  'ADMIN_AI_CONTENT_AUTO_GENERATION_WORKER_ENABLED',
]);

// Stage 2-only Admin APIs still use the Stage 2 database readiness contract.
// Any Stage 3 worker additionally requires Stage 3 SQL objects/grants to exist.
export async function checkContentReadiness({db,env=process.env}={}) {
  if(env.ADMIN_AI_CONTENT_ENABLED!=='true')return {ready:false,code:'AIC_DISABLED'};
  if(typeof db?.rpc!=='function')return {ready:false,code:'AIC_DATABASE_NOT_READY'};
  try{
    const stage2=await execute(db.rpc('shadow_aic_readiness_v1'));
    if(stage2!==true)return {ready:false,code:'AIC_DATABASE_NOT_READY'};
    const needStage3=STAGE3_WORKERS.some(flag=>env[flag]==='true');
    if(!needStage3)return {ready:true};
    const stage3=await execute(db.rpc('shadow_aic_stage3_readiness_v1'));
    return stage3===true?{ready:true}:{ready:false,code:'AIC_STAGE3_NOT_READY'};
  }catch{
    return {ready:false,code:'AIC_DATABASE_NOT_READY'};
  }
}

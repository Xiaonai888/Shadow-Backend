import {execute} from './database.js';
export async function checkContentReadiness({db,env=process.env}={}){
 if(env.ADMIN_AI_CONTENT_ENABLED!=='true')return {ready:false,code:'AIC_DISABLED'};
 try{const rows=await execute(db.rpc('shadow_aic_readiness_v1'));return rows===true?{ready:true}:{ready:false,code:'AIC_DATABASE_NOT_READY'}}catch{return {ready:false,code:'AIC_DATABASE_NOT_READY'}}
}

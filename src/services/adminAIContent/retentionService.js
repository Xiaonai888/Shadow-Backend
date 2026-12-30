// Explicit invocation only. No timer, remote post deletion or R2 deletion.
export function createRetentionService({store,env=process.env}={}){
 if(typeof store?.archiveExpired!=='function')throw new TypeError('AIC_RETENTION_DEPENDENCIES');
 let running=false;
 return Object.freeze({async tick(){
 if(env.ADMIN_AI_CONTENT_RETENTION_ENABLED!=='true'||running)return {skipped:true,archived:0};
 running=true;try{return {skipped:false,archived:await store.archiveExpired(50)}}finally{running=false}
 }});
}

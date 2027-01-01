// One durable claim per tick. Ambiguous provider outcomes are never retried.
export function createPublishWorker({store,publish,env=process.env}={}){
 if(typeof store?.claim!=='function'||typeof store?.finish!=='function'||typeof publish!=='function')throw new TypeError('AIC_PUBLISH_DEPENDENCIES');
 let busy=false;
 const enabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true'&&env.ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED==='true';
 return Object.freeze({async tick(){
  if(busy||!enabled())return {skipped:true};busy=true;
  try{const job=await store.claim();if(!job)return {empty:true};
   let outcome='FAILED',providerId=null,errorCode='AIC_PUBLISH_DISABLED';
   if(enabled()){
    try{const result=await publish(job);if(typeof result?.id==='string'&&/^\d+(?:_\d+)?$/.test(result.id)){outcome='PUBLISHED';providerId=result.id;errorCode=null;}else {outcome='UNKNOWN';errorCode='AIC_INVALID_PROVIDER_ID';}}catch(e){outcome='UNKNOWN';errorCode=['AIC_PUBLISH_DISABLED','AIC_TEXT_ONLY','AIC_CREDENTIALS','AIC_PROVIDER_RESPONSE'].includes(e?.message)?e.message:'AIC_PROVIDER_UNCERTAIN';}
   }
   await store.finish(job.id,job.attempt_id,outcome,providerId,...(errorCode?[errorCode]:[]));
   return {outcome};
  }finally{busy=false;}
 }});
}

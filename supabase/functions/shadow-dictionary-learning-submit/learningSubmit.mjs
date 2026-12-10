import {exact,validateBatch,readBoundedJson} from './learningSubmitValidation.mjs';
export function createLearningSubmitHandler({enabled=false,origins=[],authenticate,submit}={}){
  const allow=new Set(origins.filter(v=>{try{const u=new URL(v);return u.protocol==='https:'&&u.origin===v;}catch{return false;}}));
  return async function handle(req){
    const origin=req.headers.get('origin');
    const headers={'Cache-Control':'no-store','Vary':'Origin','Content-Type':'application/json'};
    const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
    if(!origin||!allow.has(origin))return reply(403,{code:'ORIGIN_DENIED'});
    Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, accept','Access-Control-Max-Age':'600'});
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')return reply(405,{code:'METHOD_DENIED'});
    if(enabled!==true||typeof authenticate!=='function'||typeof submit!=='function')return reply(503,{code:'LEARNING_DISABLED'});
    let scope;try{scope=await authenticate(req.headers.get('authorization'));if(!/^[a-f0-9]{64}$/u.test(scope))throw Error();}catch{return reply(401,{code:'LEARNING_UNAUTHORIZED'});}
    if(!/^application\/json(?:\s*;|$)/iu.test(req.headers.get('content-type')||''))return reply(415,{code:'INVALID_CONTENT_TYPE'});
    let batch;try{batch=validateBatch(await readBoundedJson(req));}catch{return reply(400,{code:'INVALID_BATCH'});}
    try{
      const r=await submit({p_scope:scope,p_batch_id:batch.batchId,p_words:batch.words});
      if(!exact(r,['schema','batchId','status'])||r.schema!==1||r.batchId!==batch.batchId||r.status!=='accepted')throw Error('Invalid receipt');
      return reply(200,{schema:1,batchId:r.batchId,status:'accepted'});
    }catch(e){if(e?.code==='DAILY_LIMIT')return reply(429,{code:'DAILY_LIMIT'});if(e?.code==='QUEUE_FULL')return reply(503,{code:'QUEUE_FULL'});return reply(503,{code:'LEARNING_UNAVAILABLE'});}
  };
}

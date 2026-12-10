import {readJson,isUuid,validateClaim,validateFinish} from './learningValidation.mjs';
export function createLearningRpc({url,key,fetcher=globalThis.fetch}={}){
  const u=new URL(url);
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Invalid Supabase URL');
  // The managed runtime provides the legacy server-only service role key.
  // No public key or user token may be used for these RPCs.
  if(typeof key!=='string'||key.length<20||key.startsWith('sb_publishable_'))throw Error('Missing server key');
  async function rpc(name,args){
    const headers={apikey:key,'Content-Type':'application/json',Accept:'application/json'};
    if(!key.startsWith('sb_secret_'))headers.Authorization=`Bearer ${key}`;
    const response=await fetcher(`${u.origin}/rest/v1/rpc/${name}`,{method:'POST',headers,body:JSON.stringify(args),redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000)});
    return readJson(response);
  }
  return Object.freeze({
    async claim(){return validateClaim(await rpc('shadow_dictionary_learning_claim',{}));},
    async finish(runId,results){if(!isUuid(runId)||!(results===null||Array.isArray(results)))throw Error('Invalid finish request');return validateFinish(await rpc('shadow_dictionary_learning_finish',{p_run_id:runId,p_results:results}));}
  });
}

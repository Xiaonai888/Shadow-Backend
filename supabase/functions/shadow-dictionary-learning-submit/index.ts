import { createLearningAuthenticator } from './learningSubmitAuth.mjs';
import { createLearningSubmitHandler } from './learningSubmit.mjs';
import { readBoundedJson } from './learningSubmitValidation.mjs';
const env=(name:string)=>Deno.env.get(name)||'';
const project=env('SUPABASE_URL');
const serviceKey=env('SUPABASE_SERVICE_ROLE_KEY');
const signingSecret=env('SHADOW_DICTIONARY_LEARNING_SIGNING_SECRET');
const scopeSecret=env('SHADOW_DICTIONARY_LEARNING_SCOPE_SECRET');
const enabled=env('SHADOW_DICTIONARY_LEARNING_UPLOAD_ENABLED')==='true' && Boolean(project&&serviceKey&&signingSecret.length>=32&&scopeSecret.length>=32&&signingSecret!==scopeSecret);
async function submit(args:Record<string,unknown>){
  const r=await fetch(new URL('/rest/v1/rpc/shadow_dictionary_learning_submit',project),{method:'POST',headers:{apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(10000)});
  const body=await readBoundedJson(r,4096);
  if(!r.ok){const code=body?.message==='DICTIONARY_LEARNING_DAILY_LIMIT'?'DAILY_LIMIT':body?.message==='DICTIONARY_LEARNING_QUEUE_FULL'?'QUEUE_FULL':'RPC_FAILED';throw Object.assign(Error('Learning RPC failed'),{code});}
  return body;
}
// This endpoint uses its own scoped JWT verification, not Supabase Auth JWTs.
// Deploy with gateway JWT verification disabled only after configuring this verifier.
Deno.serve(createLearningSubmitHandler({enabled,origins:env('SHADOW_DICTIONARY_LEARNING_ALLOWED_ORIGINS').split(',').map(x=>x.trim()).filter(Boolean),authenticate:createLearningAuthenticator({signingSecret,scopeSecret}),submit}));

import {shadowGeminiConfig,geminiError} from '../gemini/shadowGeminiConfig.js'
export function adminLlmEnabled(env=process.env){return env.SHADOW_ADMIN_CHAT_GEMINI_ENABLED==='true'&&env.SHADOW_ADMIN_CHAT_GEMINI_DATA_SHARING_CONFIRMED==='true'&&env.SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED==='true'}
async function readBounded(response){
  const max=65536
  if(!response.body||Number(response.headers.get('content-length')||0)>max){await response.body?.cancel().catch(()=>{});throw geminiError('SHADOW_AI_GEMINI_INVALID_RESPONSE')}
  const reader=response.body.getReader(),chunks=[];let bytes=0
  try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>max)throw geminiError('SHADOW_AI_GEMINI_INVALID_RESPONSE');chunks.push(Buffer.from(value))}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function createAdminLlmTransport({db,env=process.env,fetchImpl=globalThis.fetch,now=Date.now}={}){
  if(typeof db?.rpc!=='function'||typeof fetchImpl!=='function'||typeof now!=='function')throw new TypeError('Gemini dependencies required')
  let busy=false,cooldownUntil=0
  return async function generate(body){
    if(!adminLlmEnabled(env))throw geminiError('SHADOW_AI_GEMINI_DISABLED')
    const config=shadowGeminiConfig(env)
    const json=JSON.stringify(body)
    if(typeof json!=='string'||Buffer.byteLength(json,'utf8')>48000||!body?.systemInstruction||!Array.isArray(body.contents)||body.contents.length!==1||body.tools!==undefined||body.generationConfig?.maxOutputTokens!==1536)throw geminiError('SHADOW_AI_GEMINI_INVALID_REQUEST',400)
    if(busy||now()<cooldownUntil)throw geminiError('SHADOW_AI_GEMINI_BUSY',429)
    busy=true
    try{
      const {data,error}=await db.rpc('shadow_ai_gemini_reserve_v1',{p_daily_limit:config.dailyLimit}).abortSignal(AbortSignal.timeout(5000))
      if(error||typeof data!=='boolean')throw geminiError('SHADOW_AI_GEMINI_QUOTA_UNAVAILABLE')
      if(!data)throw geminiError('SHADOW_AI_GEMINI_QUOTA',429)
      const response=await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),headers:{'Content-Type':'application/json','x-goog-api-key':config.apiKey},body:json})
      if(!response.ok){await response.body?.cancel().catch(()=>{});cooldownUntil=now()+60000;throw geminiError(response.status===429?'SHADOW_AI_GEMINI_PROVIDER_LIMIT':'SHADOW_AI_GEMINI_PROVIDER_ERROR',response.status===429?429:503)}
      return await readBounded(response)
    }catch(e){if(/^SHADOW_AI_GEMINI_[A-Z_]+$/u.test(e?.code??''))throw e;cooldownUntil=now()+60000;throw geminiError('SHADOW_AI_GEMINI_UNAVAILABLE')}
    finally{busy=false}
  }
}

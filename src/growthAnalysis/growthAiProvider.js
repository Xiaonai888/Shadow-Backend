import {validateGrowthAiResponse} from './growthAiResponse.js';
export function createGrowthAiProvider({policy,apiKey,fetcher=globalThis.fetch}){
 return async input=>{
 if(!policy.enabled)throw Error('GROWTH_AI_DISABLED');
 const response=await fetcher('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},signal:AbortSignal.timeout(policy.timeoutMs),body:JSON.stringify({model:policy.model,max_completion_tokens:policy.maxOutputTokens,response_format:{type:'json_object'},messages:[{role:'system',content:'Return JSON {"advice":[{"issue_id":"...","recommendation":"..."}]}. One investigation recommendation per issue. Never claim a cause, request credentials, or execute actions.'},{role:'user',content:JSON.stringify(input)}]})});
 if(!response.ok)throw Error('GROWTH_AI_PROVIDER_FAILED');
 const data=await response.json();
 return validateGrowthAiResponse(data?.choices?.[0]?.message?.content,input);
 };
}

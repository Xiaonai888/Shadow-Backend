import {LibraryError} from './database.js';
export async function generateText(config,prompt,fetchImpl=globalThis.fetch){
 let response,body;
 try{response=await fetchImpl('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:`Bearer ${config.key}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,store:false,instructions:prompt.instructions,input:prompt.input,max_output_tokens:config.maxOutputTokens,text:{format:{type:'json_schema',name:'shadow_content',strict:true,schema:prompt.schema}}})});if(!response.ok){await response.body?.cancel();throw Error();}body=await response.json();}catch{throw new LibraryError('AIC_PROVIDER_UNAVAILABLE');}
 if(body?.status!=='completed'||!Array.isArray(body.output))throw new LibraryError('AIC_PROVIDER_INCOMPLETE');
 const parts=body.output.filter(x=>x?.type==='message'&&x.role==='assistant').flatMap(x=>Array.isArray(x.content)?x.content:[]);
 if(parts.some(x=>x?.type==='refusal'))throw new LibraryError('AIC_PROVIDER_REFUSED');
 let data;try{data=JSON.parse(parts.filter(x=>x?.type==='output_text'&&typeof x.text==='string').map(x=>x.text).join(''));}catch{throw new LibraryError('AIC_PROVIDER_INVALID_OUTPUT');}
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==3||!['title','caption','body'].every(k=>typeof data[k]==='string'))throw new LibraryError('AIC_PROVIDER_INVALID_OUTPUT');
 const token=v=>Number.isSafeInteger(v)&&v>=0?v:null;
 return {data,usage:{inputTokens:token(body.usage?.input_tokens),outputTokens:token(body.usage?.output_tokens)}};
}

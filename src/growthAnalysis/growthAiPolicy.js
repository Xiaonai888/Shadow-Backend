export function growthAiPolicy(env=process.env){
 const enabled=env.SHADOW_GROWTH_AI_ENABLED==='true';
 if(!enabled)return Object.freeze({enabled:false});
 const model=env.SHADOW_GROWTH_AI_MODEL;
 if(!/^[a-zA-Z0-9._-]{1,80}$/.test(model??'')||!env.OPENAI_API_KEY)throw Error('GROWTH_AI_CONFIG_REQUIRED');
 return Object.freeze({enabled:true,model,maxOutputTokens:600,timeoutMs:20000});
}

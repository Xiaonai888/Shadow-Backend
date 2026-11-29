export function authorAutoPostRuntimeConfig(env=process.env){
 if(env.AUTHOR_AUTO_POST_WORKER_ENABLED!=='true')return {enabled:false,code:'AUTHOR_AUTO_POST_RUNTIME_DISABLED'}
 if(!/^[a-fA-F0-9]{64}$/.test(env.SOCIAL_MEDIA_TOKEN_KEY||''))return {enabled:false,code:'AUTHOR_AUTO_POST_VAULT_UNAVAILABLE'}
 if(!/^v[1-9]\d*\.\d+$/.test(env.SOCIAL_META_GRAPH_VERSION||'')||!String(env.SOCIAL_META_APP_SECRET||'').trim())return {enabled:false,code:'AUTHOR_AUTO_POST_META_CONFIG_REQUIRED'}
 return {enabled:true,code:null,refreshEnabled:env.AUTHOR_AUTO_POST_REFRESH_ENABLED==='true'}
}

import {autoPostError} from './authorAutoPostRpc.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
export function authorThreadsEnvironment(env=process.env){
 const value=env.SOCIAL_THREADS_AUTHOR_OAUTH_REDIRECT_URI
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname==='/'||u.href!==value||value===env.SOCIAL_THREADS_OAUTH_REDIRECT_URI)throw new Error()}catch{throw autoPostError('THREADS_CONFIG_REQUIRED',503)}
 return {...env,SOCIAL_THREADS_OAUTH_REDIRECT_URI:value}
}
export function createAuthorAutoPostThreadsOAuth({connections,stateStore,threads}={}){
 if(![connections?.access,connections?.save,stateStore?.issue,stateStore?.consume,threads?.authorizationUrl,threads?.complete].every(v=>typeof v==='function'))throw new TypeError('AUTHOR_AUTO_POST_THREADS_DEPENDENCIES')
 async function context(actor){
  const c=authorConnectionContext(await connections.access(actor,'threads'))
  return {c,stateContext:{actorId:`author:${c.authorId}`,sessionBinding:c.sessionHash,provider:'threads'}}
 }
 return {
  async start(actor){const {stateContext}=await context(actor);return {authorizationUrl:threads.authorizationUrl(await stateStore.issue(stateContext))}},
  async complete(actor,{state,code}={}){
   if(typeof state!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(state)||typeof code!=='string'||!code||code.length>8192||/\s/.test(code))throw autoPostError('THREADS_CODE_INVALID')
   const {c,stateContext}=await context(actor)
   await stateStore.consume(stateContext,state)
   const result=await threads.complete(code)
   if(result?.platform!=='threads')throw autoPostError('THREADS_RESPONSE_INVALID',502)
   return connections.save(c,{platform:'threads',externalId:result.externalId,displayName:result.displayName,token:result.token,expiresAt:result.expiresAt})
  }
 }
}

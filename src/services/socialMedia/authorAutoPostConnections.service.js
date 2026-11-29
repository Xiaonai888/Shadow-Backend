import {createHash} from 'node:crypto'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const external=/^\d{1,40}$/
const cipher=/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status})
const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw fail('AUTHOR_AUTO_POST_INVALID');return v.toLowerCase()}
export function authorConnectionContext({userId,authorId,sessionBinding}={}){
 if(typeof sessionBinding!=='string'||!sessionBinding||sessionBinding.length>16384)throw fail('AUTHOR_AUTO_POST_UNAUTHORIZED',401)
 return {userId:id(userId),authorId:id(authorId),sessionBinding,sessionHash:createHash('sha256').update(JSON.stringify(['author-auto-post',userId.toLowerCase(),authorId.toLowerCase(),sessionBinding])).digest('hex')}
}
export function createAuthorAutoPostConnections({db}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_CONNECTION_DB_REQUIRED')
 async function call(name,args){
  const {data,error}=await db.rpc(name,args)
  if(error||!data||typeof data.state!=='string')throw fail('AUTHOR_AUTO_POST_DATABASE_ERROR',503)
  if(data.state==='ok')return data
  const states={invalid:400,not_found:404,disabled:403,suspended:403,account_conflict:409,connection_limit:409,selection_expired:409}
  throw fail('AUTHOR_AUTO_POST_'+(Object.hasOwn(states,data.state)?data.state.toUpperCase():'DATABASE_ERROR'),states[data.state]||503)
 }
 const invalidResponse=()=>fail('AUTHOR_AUTO_POST_CONNECTION_RESPONSE_INVALID',503)
 return {
  async stage(context,accountId,candidates){
   const c=authorConnectionContext(context)
   if(typeof accountId!=='string'||!external.test(accountId)||!Array.isArray(candidates)||candidates.length>100||new Set(candidates.map(x=>x?.external_id)).size!==candidates.length||!candidates.every(x=>typeof x?.external_id==='string'&&external.test(x.external_id)&&typeof x.display_name==='string'&&x.display_name.trim()&&x.display_name.length<=300&&typeof x.token_ciphertext==='string'&&x.token_ciphertext.length<=100000&&cipher.test(x.token_ciphertext)))throw fail('AUTHOR_AUTO_POST_CANDIDATES_INVALID')
   const data=await call('author_auto_post_facebook_stage_v1',{p_user:c.userId,p_author:c.authorId,p_session:c.sessionHash,p_account:accountId,p_candidates:candidates.map(({external_id,display_name,token_ciphertext})=>({external_id,display_name,token_ciphertext}))})
   if(!uuid.test(data.selection_id||'')||!Number.isFinite(Date.parse(data.expires_at))||!Array.isArray(data.pages)||data.pages.length!==candidates.length||new Set(data.pages.map(p=>p?.external_id)).size!==data.pages.length||!data.pages.every(p=>candidates.some(x=>x.external_id===p?.external_id&&x.display_name===p.display_name)))throw invalidResponse()
   return {selectionId:data.selection_id,expiresAt:data.expires_at,pages:data.pages.map(({external_id,display_name})=>({externalId:external_id,displayName:display_name}))}
  },
  async select(context,{selectionId,pageIds}={}){
   const c=authorConnectionContext(context)
   if(!Array.isArray(pageIds)||pageIds.length<1||pageIds.length>5||new Set(pageIds).size!==pageIds.length||!pageIds.every(x=>typeof x==='string'&&external.test(x)))throw fail('AUTHOR_AUTO_POST_CONNECTION_SELECTION_INVALID')
   const data=await call('author_auto_post_facebook_select_v1',{p_user:c.userId,p_author:c.authorId,p_session:c.sessionHash,p_selection:id(selectionId),p_pages:pageIds})
   if(!Array.isArray(data.connection_ids)||data.connection_ids.length!==pageIds.length||!data.connection_ids.every(x=>typeof x==='string'&&uuid.test(x))||new Set(data.connection_ids).size!==data.connection_ids.length)throw invalidResponse()
   return {connectionIds:data.connection_ids}
  },
  async action(userId,connectionId,action){
   if(!['pause','resume','disconnect'].includes(action))throw fail('AUTHOR_AUTO_POST_INVALID')
   const connection=id(connectionId)
   const data=await call('author_auto_post_connection_action_v1',{p_user:id(userId),p_connection:connection,p_action:action})
   if(data.connection_id!==connection)throw invalidResponse()
   return {connectionId:connection}
  }
 }
}

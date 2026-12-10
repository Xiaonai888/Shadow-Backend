import { supabase } from '../../config/supabase.js'
import { bodyObject, failure, invalid, userId, uuid } from './policy.js'
import { grantMemberProfiles } from './graph.service.js'
import { workspaceEnabled } from './workspacePolicy.js'
import { workspaceUnavailable } from './workspaceRpc.js'

async function owner(user){
  const r=await supabase.rpc('cr_owner_v1',{p_user_id:user,p_write:false})
  if(r.error){const c=r.error.message;if(c==='CR_AUTHOR_REQUIRED')throw failure(c,'An active author page is required.',403);if(c==='CR_ACCOUNT_CONFLICT')throw failure(c,'Account conflict.',409);throw workspaceUnavailable()}
  if(typeof r.data!=='string'||!r.data)throw workspaceUnavailable()
  return r.data
}
async function authorizedRows(author,ids){
  const c=await supabase.from('author_registered_characters').select('id,profile_url:payload->>profile_url').eq('author_id',author).is('deleted_at',null).in('id',ids)
  if(c.error||!Array.isArray(c.data)||c.data.length>ids.length)throw workspaceUnavailable()
  const refs=c.data.filter(x=>ids.includes(x.id)&&typeof x.profile_url==='string'&&x.profile_url.length<=2048&&x.profile_url.length>0)
  if(!refs.length)return []
  const m=await supabase.from('author_character_media').select('character_id,url').eq('author_id',author).eq('kind','profile').eq('state','attached').in('character_id',refs.map(x=>x.id)).in('url',refs.map(x=>x.profile_url))
  if(m.error||!Array.isArray(m.data)||m.data.length>refs.length)throw workspaceUnavailable()
  return refs.filter(x=>m.data.some(y=>y.character_id===x.id&&y.url===x.profile_url)).map(x=>({character_id:x.id,profile_url:x.profile_url,available:true}))
}
export function createWorkspaceAvatars({enabled=workspaceEnabled,resolveOwner=owner,read=authorizedRows,sign=grantMemberProfiles}={}){
  return async function avatars(user,input){
    if(!enabled())throw failure('CR_WORKSPACE_DISABLED','Workspace sync is not enabled.',503)
    user=userId(user);const b=bodyObject(input)
    if(Object.keys(b).some(k=>k!=='character_ids')||!Array.isArray(b.character_ids)||b.character_ids.length>30)throw invalid()
    const ids=[...new Set(b.character_ids.map(x=>uuid(x)))],author=await resolveOwner(user),items=[]
    for(let i=0;i<ids.length;i+=5){
      const chunk=ids.slice(i,i+5),rows=await read(author,chunk)
      if(!Array.isArray(rows)||rows.length>chunk.length||new Set(rows.map(x=>x.character_id)).size!==rows.length||rows.some(x=>!chunk.includes(x.character_id)||typeof x.profile_url!=='string'))throw workspaceUnavailable()
      // Only verified attached profile records are signed, never a client ref.
      const granted=await sign(rows)
      if(!Array.isArray(granted)||granted.length!==rows.length||granted.some(x=>!rows.some(y=>y.character_id===x.character_id)))throw workspaceUnavailable()
      for(const x of granted)items.push({character_id:x.character_id,profile_media:x.profile_media??null})
    }
    return {ok:true,items}
  }
}
export const workspaceAvatars=createWorkspaceAvatars()

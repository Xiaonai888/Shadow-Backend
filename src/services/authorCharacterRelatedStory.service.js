import { supabase } from '../config/supabase.js'
import { characterError, characterUuid } from './authorCharacterValidation.service.js'
// An absent field preserves an existing link, null explicitly removes it.
// Accept IDs only. The frontend may parse a Shadow URL, but SQL validates ownership.
export function characterRelatedStoryArgs(body) {
  if (!body || !Object.hasOwn(body,'related_story_id')) return {p_related_story_set:false,p_related_story_id:null}
  const value = body.related_story_id
  if (value===null) return {p_related_story_set:true,p_related_story_id:null}
  try { return {p_related_story_set:true,p_related_story_id:characterUuid(value).toLowerCase()} }
  catch { throw characterError('CHARACTER_INVALID_RELATED_STORY','Select a published story from your own author page.') }
}
export async function getCharacterStoryChoices(userId,query={}) {
  if (!userId) throw characterError('LOGIN_REQUIRED','Please sign in.',401)
  const rawPage = typeof query.page==='string'||typeof query.page==='number' ? Number(query.page) : 1
  const page = Number.isSafeInteger(rawPage)&&rawPage>0 ? Math.min(100000,rawPage) : 1
  const search = typeof query.search==='string' ? query.search.trim().slice(0,100) : ''
  const {data,error} = await supabase.rpc('author_character_story_choices_v1',{p_user_id:String(userId),p_search:search,p_page:page})
  if (error?.message==='CHARACTER_AUTHOR_REQUIRED') throw characterError(error.message,'An active author page is required.',403)
  if (error?.message==='CHARACTER_ACCOUNT_CONFLICT') throw characterError(error.message,'Author account conflict. Contact support.',409)
  if (error || data?.ok!==true || !Array.isArray(data.items) || data.items.length>20 || typeof data.has_more!=='boolean') {
    console.error('[character-story-choices]',error?.code||'INVALID_RESPONSE')
    throw characterError('CHARACTER_STORY_CHOICES_UNAVAILABLE','Related stories are temporarily unavailable.',503)
  }
  return {ok:true,items:data.items.map(row=>({story_id:characterUuid(row.story_id).toLowerCase(),title:typeof row.title==='string'?row.title:''})),has_more:data.has_more}
}

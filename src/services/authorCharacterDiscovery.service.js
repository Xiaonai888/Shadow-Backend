import { supabase } from '../config/supabase.js'
import { createCharacterRankingCache, discoveryId, discoveryError, projectDetail } from './authorCharacterDiscoveryPolicy.service.js'
const unavailable = () => discoveryError('CHARACTER_DISCOVERY_UNAVAILABLE','Character discovery is temporarily unavailable.')
const notFound = () => discoveryError('CHARACTER_NOT_FOUND','Character not found.',404)
async function rpc(name,args={}) {
  const {data,error} = await supabase.rpc(name,args)
  if (error) {
    if (error.message === 'CHARACTER_NOT_FOUND') throw notFound()
    if (error.message === 'CHARACTER_READER_REQUIRED') throw discoveryError('CHARACTER_READER_REQUIRED','Please sign in.',401)
    console.error('[character-discovery]',name,error.code||'UNKNOWN')
    throw unavailable()
  }
  return data
}
const cache = createCharacterRankingCache({
  loadRanks:()=>rpc('author_character_top10_v1'),
  loadCards:ids=>rpc('author_character_public_cards_v1',{p_ids:ids}),
})
export const getPublicCharacterTop10 = () => cache.top10()
// Optional early refresh on same-process author mutations. Other instances still recheck eligibility.
export const invalidateCharacterTop10 = () => cache.invalidate()
export async function getPublicCharacterDetail(id) {
  const data = await rpc('author_character_public_detail_v1',{p_id:discoveryId(id)})
  if (data?.ok===false && data.code==='CHARACTER_NOT_FOUND') throw notFound()
  if (data?.ok!==true || !data.character) throw unavailable()
  const character = projectDetail(data.character)
  if (character.id!==discoveryId(id)) throw unavailable()
  return {ok:true,character}
}
export async function recordPublicCharacterView(id,userId) {
  // Call ONLY with req.user.user_id from requireUser; no caller-provided identity.
  if (typeof userId!=='string' || !userId.trim() || userId.length>128) throw discoveryError('CHARACTER_READER_REQUIRED','Please sign in.',401)
  const data = await rpc('author_character_record_view_v1',{p_character_id:discoveryId(id),p_reader_user_id:userId})
  if (data?.ok!==true || typeof data.counted!=='boolean') throw unavailable()
  return {ok:true,counted:data.counted}
}
// Invoke from the existing maintenance scheduler at integration time. No new environment keys.
export async function pruneOldCharacterViews() {
  const count = await rpc('author_character_prune_views_v1',{p_limit:5000})
  if (!Number.isSafeInteger(count)||count<0||count>5000) throw unavailable()
  return count
}

import { supabase } from '../config/supabase.js'
import { renderCharacterSitemapIndex, renderCharacterSitemapPage, validSitemapShard, seoError } from './authorCharacterSeoPolicy.service.js'
async function sitemapData(shard) {
  try {
    const { data, error } = await supabase.rpc('author_character_sitemap_v1', { p_shard: shard })
    if (error) throw error
    return data
  } catch (error) {
    console.error('[character-seo-sitemap]', error?.code || 'RPC_FAILED')
    throw seoError()
  }
}
// No long-lived cache: private/deleted characters must disappear on the next request.
// The rank cache is not used, because Google should discover eligible non-top-10 characters too.
export async function getCharacterSitemapIndex() {
  return renderCharacterSitemapIndex(await sitemapData(null))
}
export async function getCharacterSitemapPage(shard) {
  if (!validSitemapShard(shard)) throw seoError('CHARACTER_SITEMAP_INVALID_SHARD', 404)
  return renderCharacterSitemapPage(await sitemapData(shard), shard)
}

import { characterMediaGrant } from '../authorCharacterPrivateMedia.service.js'
import { bodyObject, invalid, knownIds, page, string, uuid } from './policy.js'
import { boundedItems, relationshipRpc, unavailable } from './rpc.js'
// Only refs returned by authorized SQL projections are signed. Never sign client input.
// Four concurrent signing operations per response; no R2 image downloads here.
export async function grantMemberProfiles(rows) {
  const items = []
  for (let i = 0; i < rows.length; i += 4) {
    const chunk = await Promise.all(rows.slice(i, i + 4).map(async row => {
      if (!row || typeof row !== 'object') throw unavailable()
      const { profile_url, character_id, name, display_name, level, available, visibility } = row
      if (typeof character_id !== 'string') throw unavailable()
      // Only member/graph projections carry layout_order; search/avatars need not.
      const hasOrder = Object.hasOwn(row, 'layout_order')
      const order = row.layout_order
      if (hasOrder && order !== null && (!Number.isInteger(order) || order < 1 || order > 10000)) throw unavailable()
      const profile_media = profile_url ? await characterMediaGrant(profile_url, 'profile') : null
      return { character_id, ...(typeof name === 'string' ? { name } : {}), ...(typeof display_name === 'string' ? { display_name } : {}), ...(Number.isInteger(level) ? { level } : {}), ...(hasOrder ? { layout_order: order } : {}), ...(typeof available === 'boolean' ? { available } : {}), ...(visibility === 'public' || visibility === 'private' ? { visibility } : {}), profile_media }
    }))
    items.push(...chunk)
  }
  return items
}
export async function searchCharacters(user, query = {}) {
  const search = string(query.search ?? '', 200, true)
  const result = await relationshipRpc('cr_search_characters_v1', user, { p_search: search, p_structure_id: uuid(query.structure_id, true), p_page: page(query.page, 10000) })
  return { ...result, items: await grantMemberProfiles(boundedItems(result, 10)) }
}
export async function readerMaps(user, characterId, query = {}) {
  const result = await relationshipRpc('cr_reader_maps_v1', user, { p_character_id: uuid(characterId), p_page: page(query.page, 2000) })
  boundedItems(result, 5)
  return result
}
async function graph(user, id, input, mode) {
  const b = bodyObject(input)
  const p = page(b.page, 1000), anchor = uuid(b.anchor_id, true), search = string(b.search ?? '', 100, true)
  if (anchor && search) throw invalid()
  const result = await relationshipRpc('cr_graph_v1', user, { p_structure_id: uuid(id), p_mode: mode, p_anchor_id: anchor, p_page: p, p_search: search, p_known_ids: knownIds(b.known_ids) })
  const items = boundedItems(result, search ? 10 : anchor || p !== 1 ? 20 : 30)
  if (!Array.isArray(result.connections) || result.connections.length > 3000 || !Array.isArray(result.retained_ids) || result.retained_ids.length > 120) throw unavailable()
  if (mode === 'reader' && items.some(row => row.available !== true || !row.profile_url)) throw unavailable()
  // SQL rechecks retained nodes on every request. The web client must remove revoked nodes.
  return { ...result, items: await grantMemberProfiles(items) }
}
// Route selects the mode, never the client body.
export const ownerGraph = (user, id, input = {}) => graph(user, id, input, 'owner')
export const readerGraph = (user, id, input = {}) => graph(user, id, input, 'reader')

import { resolveGenreTitleIds } from './genreSearchTitleIds.service.js'
import { STORY_SEARCH_CANDIDATE_LIMIT } from './storySearchCandidates.service.js'

const RPC_V1 = 'get_genre_quick_story_ids_v1'
const RPC_V2 = 'get_genre_quick_story_ids_search_v2'
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const MODES = new Set(['wait_free', 'fully_free', 'completed'])

// The SQL RPC remains the authority for access, visibility, free/paid and cursor.
// This stage only supplies bounded, scored title IDs to its existing search clause.
export async function loadQuickGenreTitleRows(client, args, candidateFilter) {
  const genre = String(args.p_genre || '')
  const group = String(args.p_relationship_group || '')
  const modes = genre && !group ? ['main', 'tag'] : ['main']
  const rows = await Promise.all(modes.map(async mode => {
    let q = client.from('shadow_reader_visible_stories_v1')
      .select('id,title')
      .eq('status', 'published')
      .is('deleted_at', null)
      .or('is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false')
    if (!args.p_can_view_adult) q = q.or('is_adult.is.null,is_adult.eq.false')
    if (args.p_language) q = q.eq('story_language', args.p_language)
    if (args.p_story_type) q = q.eq('story_type', args.p_story_type)
    if (args.p_story_setting) q = q.contains('story_settings', [args.p_story_setting])
    if (args.p_story_status) q = q.ilike('story_status', args.p_story_status)
    if (args.p_mode === 'completed' || args.p_mode === 'fully_free') q = q.ilike('story_status', 'completed')
    if (genre) {
      if (group) q = q.contains('relationship_groups', [group])
      else if (mode === 'tag') {
        const tag = genre.replace(/^#+/, '').trim()
        const spellings = [tag, tag.toLowerCase(), tag.toUpperCase(), tag.replace(/\b[a-z]/gi, c => c.toUpperCase())]
        q = q.overlaps('tags', [...new Set(spellings.flatMap(v => [v, `#${v}`]))])
      } else q = q.ilike('main_genre', genre)
    }
    const { data, error } = await q.or(candidateFilter)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(STORY_SEARCH_CANDIDATE_LIMIT)
    if (error) throw error
    return data || []
  }))
  return rows.flat()
}

export async function queryQuickGenreSearch(client, args, {
  resolveIds = resolveGenreTitleIds,
  log = console.error,
} = {}) {
  const original = () => client.rpc(RPC_V1, args)
  if (!MODES.has(args.p_mode) || !String(args.p_search || '').trim()) return original()

  let ids
  try {
    ids = await resolveIds({
      keyword: args.p_search,
      // Cursor omitted intentionally: all pages share the same candidate cache.
      scope: ['genre-quick-v2', args.p_mode, args.p_language, args.p_story_setting,
        args.p_story_type, args.p_story_status, args.p_genre, args.p_relationship_group,
        Boolean(args.p_can_view_adult)],
      loadRows: filter => loadQuickGenreTitleRows(client, args, filter),
    })
  } catch (error) {
    log('GENRE QUICK TITLE SEARCH ERROR:', error?.message || String(error))
    return original()
  }
  const safeIds = [...new Set((Array.isArray(ids) ? ids : [])
    .filter(id => typeof id === 'string' && UUID.test(id))
    .map(id => id.toLowerCase()))].slice(0, STORY_SEARCH_CANDIDATE_LIMIT)
  if (!safeIds.length) return original()

  const result = await client.rpc(RPC_V2, { ...args, p_search_story_ids: safeIds })
  if (['PGRST202', '42883'].includes(result?.error?.code)) {
    log('GENRE QUICK SEARCH V2 RPC UNAVAILABLE:', result.error.code)
    return original()
  }
  return result
}

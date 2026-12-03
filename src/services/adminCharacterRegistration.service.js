import { supabase } from '../config/supabase.js'

function positiveInteger(value, fallback, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const text = String(value)
  if (!/^\d+$/.test(text)) return fallback
  const n = Number(text)
  return Number.isSafeInteger(n) && n > 0 ? Math.min(max, n) : fallback
}

export async function getAdminCharacterRegistrationOverview(query = {}) {
  const { data, error } = await supabase.rpc('admin_character_registration_overview_v1', {
    p_search: typeof query.search === 'string' ? query.search.trim().slice(0, 100) : '',
    p_page: positiveInteger(query.page, 1, 100000),
    p_limit: positiveInteger(query.limit, 20, 50),
  })
  if (error || data?.ok !== true || !Array.isArray(data.items) || !data.summary) {
    console.error('[admin-character-registration]', error?.code || 'INVALID_RESPONSE')
    throw Object.assign(new Error('Character Registration monitoring is temporarily unavailable.'), {
      statusCode: 503, code: 'ADMIN_CHARACTER_REGISTRATION_UNAVAILABLE',
    })
  }
  return data
}

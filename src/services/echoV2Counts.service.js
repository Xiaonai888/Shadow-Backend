import { supabase } from '../config/supabase.js'

const MAX_SOURCES = 200

export async function readEchoV2Counts(sources, { db = supabase } = {}) {
  const wanted = new Map()
  for (const source of sources || []) {
    const type = String(source?.type || '').trim()
    const id = String(source?.id || '').trim()
    if (!type || !id) continue
    wanted.set(JSON.stringify([type, id]), {
      source_type: type,
      source_id: id,
    })
  }

  const pairs = [...wanted.values()]
  const counts = []
  for (let offset = 0; offset < pairs.length; offset += MAX_SOURCES) {
    const batch = pairs.slice(offset, offset + MAX_SOURCES)
    const { data, error } = await db.rpc('shadow_echo_v2_source_counts_v1', {
      p_sources: batch,
    })
    if (error) throw error
    if (!Array.isArray(data) || data.length > batch.length) {
      throw new Error('Invalid Echo V2 counts response')
    }

    const expected = new Set(batch.map(row => JSON.stringify([row.source_type, row.source_id])))
    for (const row of data) {
      const key = JSON.stringify([String(row?.source_type || ''), String(row?.source_id || '')])
      const count = row?.share_count
      if (!expected.delete(key) || !Number.isSafeInteger(count) || count < 1) {
        throw new Error('Invalid Echo V2 source count')
      }
      counts.push(row)
    }
  }
  return counts
}

import { supabase } from '../config/supabase.js'

const MAX_UPDATES = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Accepts compare-and-swap updates only. No blind upserts.
export async function saveLifecycleUpdates(updates) {
  if (process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true') {
    return { saved: 0, disabled: true }
  }
  if (!Array.isArray(updates) || updates.length > MAX_UPDATES) {
    throw new Error('INVALID_LIFECYCLE_UPDATES')
  }
  if (!updates.length) return { saved: 0, disabled: false }

  const ids = new Set()
  const rows = updates.map(row => {
    const id = String(row?.story_id ?? '').toLowerCase()
    const sample = row?.state?.lastSampleId
    const expected = row?.expected_sample_id
    const date = row?.updated_at
    if (!UUID.test(id) || ids.has(id) || typeof sample !== 'string' || !sample ||
        !(expected === null || (typeof expected === 'string' && expected.length > 0)) ||
        !Number.isFinite(Date.parse(date))) {
      throw new Error('INVALID_LIFECYCLE_STATE')
    }
    ids.add(id)
    return { story_id: id, state: row.state, expected_sample_id: expected, updated_at: date }
  })

  const { data, error } = await supabase.rpc('shadow_distribution_save_states', { p_rows: rows })
  if (error) throw error
  const saved = Number(data)
  if (!Number.isInteger(saved) || saved < 0 || saved > rows.length) {
    throw new Error('INVALID_LIFECYCLE_WRITE_RESULT')
  }
  return { saved, disabled: false, skipped: rows.length - saved }
}

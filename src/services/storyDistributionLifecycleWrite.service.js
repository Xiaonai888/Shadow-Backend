import { supabase } from '../config/supabase.js'

const MAX_UPDATES = 100

export async function saveLifecycleUpdates(updates) {
  if (
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true'
  ) {
    return {
      saved: 0,
      disabled: true,
    }
  }

  if (
    !Array.isArray(updates) ||
    updates.length > MAX_UPDATES
  ) {
    throw new Error('INVALID_LIFECYCLE_UPDATES')
  }

  if (!updates.length) {
    return {
      saved: 0,
      disabled: false,
    }
  }

  const unique = new Map()

  for (const row of updates) {
    if (
      !row?.story_id ||
      !row?.state?.lastSampleId ||
      !row?.updated_at
    ) {
      throw new Error('INVALID_LIFECYCLE_STATE')
    }

    unique.set(row.story_id, row)
  }

  const rows = [...unique.values()]

  const { error } = await supabase
    .from('story_distribution_lifecycle_state')
    .upsert(rows, {
      onConflict: 'story_id',
    })

  if (error) {
    throw error
  }

  return {
    saved: rows.length,
    disabled: false,
  }
}

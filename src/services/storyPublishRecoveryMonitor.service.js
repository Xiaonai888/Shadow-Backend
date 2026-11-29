import { supabase } from '../config/supabase.js'

const states = new Set(['pending', 'retrying', 'succeeded', 'recovered', 'failed', 'cancelled'])

export class PublishRecoveryReportInputError extends Error {}

function cambodiaToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new PublishRecoveryReportInputError('Invalid date')
  const time = Date.parse(`${value}T00:00:00Z`)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new PublishRecoveryReportInputError('Invalid date')
  return time
}

export function normalizePublishRecoveryFilters(query = {}) {
  const today = cambodiaToday()
  const from = query.from ?? today
  const to = query.to ?? today
  const start = parseDate(from)
  const end = parseDate(to)
  if (start > end || to > today || end - start > 30 * 86400000) throw new PublishRecoveryReportInputError('Choose a valid range of up to 31 days')
  const state = query.state === undefined || query.state === '' || query.state === 'all' ? null : query.state
  if (state !== null && !states.has(state)) throw new PublishRecoveryReportInputError('Invalid recovery state')
  const rawPage = query.page ?? '1'
  if (typeof rawPage !== 'string' || !/^\d{1,3}$/.test(rawPage)) throw new PublishRecoveryReportInputError('Invalid page')
  const page = Number(rawPage)
  if (page < 1 || page > 100) throw new PublishRecoveryReportInputError('Invalid page')
  return { p_from: from, p_to: to, p_state: state, p_page: page }
}

export async function getPublishRecoveryMonitor(query, client = supabase) {
  const filters = normalizePublishRecoveryFilters(query)
  const { data, error } = await client.rpc('get_story_publish_recovery_monitor_v1', filters)
  if (error) throw error
  if (!data || typeof data !== 'object' || !data.summary || !Array.isArray(data.history)) throw new Error('Invalid publish recovery report')
  return data
}

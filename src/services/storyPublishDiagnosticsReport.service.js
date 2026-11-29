import { supabase } from '../config/supabase.js'

export class PublishDiagnosticsInputError extends Error {}

function todayInCambodia() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Phnom_Penh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function parsePublishDiagnosticsFilters(query = {}) {
  const today = todayInCambodia()
  const from = query.from ?? today
  const to = query.to ?? today
  const outcome = query.outcome ?? 'all'
  const page = query.page ?? '1'
  if (!validDate(from) || !validDate(to) || from > to || to > today || Date.parse(to) - Date.parse(from) > 30 * 86400000 ||
      !['all', 'retrying', 'failed', 'recovered'].includes(outcome) || typeof page !== 'string' || !/^[1-9]\d{0,2}$/.test(page) || Number(page) > 100) {
    throw new PublishDiagnosticsInputError('Invalid diagnostics filters')
  }
  return { p_from: from, p_to: to, p_outcome: outcome === 'all' ? null : outcome, p_page: Number(page) }
}

export async function getStoryPublishDiagnosticsReport(query, db = supabase) {
  const { data, error } = await db.rpc('get_story_publish_diagnostics_report_v1', parsePublishDiagnosticsFilters(query))
  if (error) throw error
  if (!data || !Array.isArray(data.attempts)) throw new Error('Invalid diagnostics report response')
  return data
}

export async function getStoryPublishDiagnosticsDetail(traceId, db = supabase) {
  if (typeof traceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(traceId)) {
    throw new PublishDiagnosticsInputError('Invalid trace ID')
  }
  const { data, error } = await db.rpc('get_story_publish_diagnostics_detail_v1', { p_trace_id: traceId })
  if (error) throw error
  if (data !== null && (!data?.selected_attempt || !Array.isArray(data.attempts))) throw new Error('Invalid diagnostics detail response')
  return data
}

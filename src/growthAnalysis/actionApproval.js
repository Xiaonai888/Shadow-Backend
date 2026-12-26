import { memoryKey, normalizeIssue } from './problemMemory.js'

export const ACTION_KINDS = Object.freeze([
  'technical_investigation','onboarding_review','content_update_review',
  'campaign_review','manual_review',
])
export const ACTION_STATES = Object.freeze([
  'proposed','approved','rejected','in_progress','awaiting_verification',
  'evidence_recorded','closed_improved','closed_no_improvement',
  'closed_inconclusive','cancelled',
])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ADMIN_ID = /^[A-Za-z0-9_-]{3,128}$/

export function actionError(code, stage, dbCode) {
  return Object.assign(new Error(code), { code, stage,
    ...(typeof dbCode === 'string' ? { dbCode: dbCode.slice(0, 64) } : {}) })
}

// Pass ONLY req.admin returned by the already verified requireAdminSession
// middleware. Do not bind any of these fields from a request body or header.
export function requireGrowthAdmin(admin) {
  if (!admin || !['owner','admin'].includes(admin.role) ||
      admin.status !== 'active' || admin.has_all_permissions !== true ||
      !admin.session || !ADMIN_ID.test(String(admin.admin_id || ''))) {
    throw actionError('GROWTH_ADMIN_REQUIRED','authorization')
  }
  return String(admin.admin_id)
}
export function validateActionId(id) {
  if (typeof id !== 'string' || !UUID.test(id))
    throw actionError('GROWTH_INVALID_ACTION_ID','validation')
  return id
}
export function validateKind(kind) {
  if (!ACTION_KINDS.includes(kind)) throw actionError('GROWTH_INVALID_ACTION_KIND','validation')
  return kind
}
export function validateSummary(summary) {
  if (typeof summary !== 'string' || summary.trim().length < 12 ||
      summary.trim().length > 500 || /[\x00-\x1f\x7f]/.test(summary))
    throw actionError('GROWTH_INVALID_SUMMARY','validation')
  return summary.trim()
}
export function validateNote(note, required = false) {
  if (note != null && typeof note !== 'string') throw actionError('GROWTH_INVALID_NOTE','validation')
  const value = String(note || '').trim()
  if ((required && value.length < 12) || value.length > 300 || /[\x00-\x1f\x7f]/.test(value))
    throw actionError('GROWTH_INVALID_NOTE','validation')
  return value || null
}
export function normalizeProposal({ issue, period, kind, summary }) {
  const problem = normalizeIssue(issue)
  const key = memoryKey(problem, period)
  return Object.freeze({ problem_key:key, kind:validateKind(kind),summary:validateSummary(summary) })
}
export function validateActionRow(row) {
  if (!row || !UUID.test(String(row.action_id || '')) ||
      !ACTION_STATES.includes(row.status) || !Number.isInteger(row.version) || row.version<1 ||
      typeof row.problem_key !== 'string' || !/^(daily|weekly|monthly):decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$/.test(row.problem_key) ||
      !ACTION_KINDS.includes(row.action_kind) || typeof row.summary !== 'string')
    throw actionError('GROWTH_INVALID_ACTION_ROW','action_read')
  return Object.freeze({...row})
}

// Batch 08: central boundary checks for an unmounted owner/admin-only API.
// All identity is supplied by requireAdminSession, never by client input.
import { requireGrowthAdmin, validateActionId, validateKind, validateSummary, validateNote, actionError } from './actionApproval.js'
import { validateCompletedDay, yesterday } from './growthConfig.js'

export function requireGrowthApiAdmin(req, res, next) {
  try { requireGrowthAdmin(req?.admin); return next() }
  catch { return res.status(403).json({ok:false,code:'GROWTH_ADMIN_REQUIRED',stage:'authorization'}) }
}
export function apiError(code, stage='validation') { return actionError(code,stage) }
function plainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype }
export function bodyObject(body, allowed) {
  if (!plainObject(body) || JSON.stringify(body).length>2048 || Object.keys(body).some(k=>!allowed.includes(k)))
    throw apiError('GROWTH_INVALID_BODY')
  return body
}
export function queryObject(query, allowed) {
  if (!query || typeof query!=='object' || Array.isArray(query) || Object.keys(query).some(k=>!allowed.includes(k)))
    throw apiError('GROWTH_INVALID_QUERY')
  return query
}
export function parsePeriodQuery(query, clock=Date.now) {
  const q=queryObject(query ?? {},['period','end'])
  const period=q.period===undefined?'daily':q.period
  if (!['daily','weekly','monthly'].includes(period)) throw apiError('GROWTH_INVALID_PERIOD')
  const end=q.end===undefined?yesterday(clock()):q.end
  validateCompletedDay(end,clock())
  return {period,end}
}
export function parseDayQuery(query,clock=Date.now) {
  const q=queryObject(query??{},['day'])
  const day=q.day===undefined?yesterday(clock()):q.day
  return validateCompletedDay(day,clock())
}
export function parseLimitQuery(query) {
  const q=queryObject(query??{},['limit'])
  const v=q.limit===undefined?'30':q.limit
  if (typeof v!=='string'|| !/^(?:[1-9]|[12][0-9]|30)$/.test(v))
    throw apiError('GROWTH_INVALID_LIMIT')
  return Number(v)
}
export function parseProposal(body) {
  const b=bodyObject(body,['period','issue_id','kind','summary'])
  if (!['daily','weekly','monthly'].includes(b.period) ||
      typeof b.issue_id!=='string' || !/^decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$/.test(b.issue_id))
    throw apiError('GROWTH_INVALID_PROPOSAL')
  return {period:b.period,issue_id:b.issue_id,kind:validateKind(b.kind),summary:validateSummary(b.summary)}
}
export function parseActionId(params) { return validateActionId(params?.id) }
export function parseDecision(body) {
  const b=bodyObject(body,['decision','note'])
  if (!['approved','rejected'].includes(b.decision)) throw apiError('GROWTH_INVALID_DECISION')
  return {decision:b.decision,note:validateNote(b.note,b.decision==='rejected')}
}
export function parseNote(body,{required=false}={}) {
  const b=bodyObject(body,['note'])
  return validateNote(b.note,required)
}
export function parseEmptyBody(body) { bodyObject(body??{},[]) }

const SAFE_CODES = /^(?:GROWTH_[A-Z0-9_]{2,64}|INVALID_GROWTH_DATE)$/
export function growthHttpError(error) {
  const raw=String(error?.code||error?.message||'')
  const code=SAFE_CODES.test(raw)?raw:'GROWTH_INTERNAL_ERROR'
  const stage=/^[a-z_]{2,42}$/.test(error?.stage||'')?error.stage:'growth_api'
  const status=code==='GROWTH_ADMIN_REQUIRED'?403
    :code==='GROWTH_ACTION_NOT_FOUND'?404
    :code==='GROWTH_ACTION_STATE_CONFLICT'||code==='GROWTH_PROBLEM_NOT_OPEN'||code==='GROWTH_ISSUE_NOT_OBSERVED'||code==='GROWTH_REPORT_INCOMPLETE'?409
    :code==='GROWTH_AGGREGATION_BUSY'||code==='GROWTH_BUSY'||code==='GROWTH_COOLDOWN'?503
    :/^(?:GROWTH_INVALID_|GROWTH_DATE_OUT_OF_RANGE|GROWTH_VERIFICATION_(?:OUT_OF_PERIOD|NOT_READY)|GROWTH_EVIDENCE_OVERLAP|INVALID_GROWTH_DATE)/.test(code)?400
    :503
  const dbCode=/^[0-9A-Z]{4,8}$/.test(error?.dbCode||'')?error.dbCode:null
  return {status,body:{ok:false,code,stage,...(dbCode?{db_code:dbCode}:{})}}
}

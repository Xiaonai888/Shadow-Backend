import {
  actionError, requireGrowthAdmin, validateActionId, validateNote,
  normalizeProposal, validateActionRow,
} from './actionApproval.js'
import { evaluateSolution } from './solutionVerification.js'

const TABLE='shadow_growth_action_center'
const FIELDS='action_id,problem_key,action_kind,summary,status,verification,work_started_at,work_completed_at,version,created_at,updated_at'
const RESULTS=Object.freeze({
  observed_improvement:'closed_improved',
  no_observed_improvement:'closed_no_improvement',
  inconclusive:'closed_inconclusive',
})

function codeForRpc(error) {
  const msg = String(error?.message||'')
  if (/GROWTH_ACTION_STATE_CONFLICT/.test(msg)) return 'GROWTH_ACTION_STATE_CONFLICT'
  if (/GROWTH_ACTION_NOT_FOUND/.test(msg)) return 'GROWTH_ACTION_NOT_FOUND'
  if (/GROWTH_PROBLEM_NOT_OPEN/.test(msg)) return 'GROWTH_PROBLEM_NOT_OPEN'
  if (/GROWTH_(INVALID|REASON_REQUIRED|VERIFICATION_RESULT_MISMATCH)/.test(msg)) return 'GROWTH_RPC_REJECTED'
  return 'GROWTH_ACTION_DB_FAILED'
}
async function unwrap(request, stage) {
  let response
  try { response=await request }
  catch(error) { throw actionError('GROWTH_ACTION_DB_FAILED',stage,error?.code) }
  if (!response || response.error) {
    throw actionError(codeForRpc(response?.error),stage,response?.error?.code)
  }
  if (!Object.hasOwn(response,'data')) throw actionError('GROWTH_INVALID_ACTION_RESPONSE',stage)
  return response.data
}
function checkTransitionResult(row,id,status) {
  if (!row || row.action_id!==id || row.status!==status ||
      !Number.isInteger(row.version) || row.version<1 || row.version>12)
    throw actionError('GROWTH_INVALID_ACTION_RESPONSE','action_transition')
  return Object.freeze({action_id:id,status,version:row.version})
}
function validateActor(admin) { return requireGrowthAdmin(admin) }

// NO router, scheduler, HTTP access, external campaign, deploy, or automatic
// side effect. Later integration MUST pass middleware-verified req.admin only.
export function createGrowthActionCenter({db,evidenceReader}={}) {
  if (typeof db?.rpc!=='function' || typeof db?.from!=='function')
    throw new TypeError('GROWTH_DB_REQUIRED')
  async function propose({issue,period,kind,summary}) {
    const value=normalizeProposal({issue,period,kind,summary})
    const data=await unwrap(db.rpc('propose_shadow_growth_action_v1',{
      p_problem_key:value.problem_key,p_kind:value.kind,p_summary:value.summary,
    }),'action_proposal')
    if (!data || typeof data.action_id!=='string' ||
        !Number.isInteger(data.version) || typeof data.status!=='string')
      throw actionError('GROWTH_INVALID_ACTION_RESPONSE','action_proposal')
    validateActionId(data.action_id)
    return Object.freeze({action_id:data.action_id,status:data.status,version:data.version})
  }
  async function get({id,admin}) {
    validateActor(admin);validateActionId(id)
    const data=await unwrap(db.from(TABLE).select(FIELDS).eq('action_id',id)
      .limit(1).maybeSingle(),'action_read')
    if (!data) throw actionError('GROWTH_ACTION_NOT_FOUND','action_read')
    return validateActionRow(data)
  }
  async function list({admin,limit=30}={}) {
    validateActor(admin)
    if (!Number.isInteger(limit) || limit<1 || limit>30)
      throw actionError('GROWTH_INVALID_LIMIT','action_list')
    const rows=await unwrap(db.from(TABLE).select(FIELDS)
      .order('created_at',{ascending:false}).order('action_id',{ascending:false})
      .limit(limit),'action_list')
    if (!Array.isArray(rows) || rows.length>limit)
      throw actionError('GROWTH_INVALID_ACTION_RESPONSE','action_list')
    return Object.freeze(rows.map(validateActionRow))
  }
  async function transition({id,admin,expected,next,note=null,verification=null}) {
    const actor=validateActor(admin)
    validateActionId(id)
    const safeNote=validateNote(note,
      ['rejected','cancelled','closed_improved','closed_no_improvement','closed_inconclusive'].includes(next))
    const data=await unwrap(db.rpc('transition_shadow_growth_action_v1',{
      p_action_id:id,p_expected:expected,p_next:next,p_actor:actor,
      p_note:safeNote,p_verification:verification,
    }),'action_transition')
    return checkTransitionResult(data,id,next)
  }
  const decide=async ({id,admin,decision,note})=>{
    if (!['approved','rejected'].includes(decision)) throw actionError('GROWTH_INVALID_DECISION','validation')
    return transition({id,admin,expected:'proposed',next:decision,note})
  }
  const begin=({id,admin})=>transition({id,admin,expected:'approved',next:'in_progress'})
  const submitForVerification=({id,admin})=>transition({id,admin,
    expected:'in_progress',next:'awaiting_verification'})
  async function recordVerification({id,admin}) {
    validateActor(admin)
    if (typeof evidenceReader!=='function') throw actionError('GROWTH_EVIDENCE_READER_REQUIRED','verification')
    const row=await get({id,admin})
    if (row.status!=='awaiting_verification') throw actionError('GROWTH_ACTION_STATE_CONFLICT','verification')
    // Evidence must come from the injected trusted, aggregate-only snapshot
    // reader. Never accept baseline/after numbers from a browser request.
    const metric=row.problem_key.split(':decline_')[1]
    let evidence
    try { evidence=await evidenceReader({id,problem_key:row.problem_key,metric,kind:row.action_kind}) }
    catch(error){throw actionError('GROWTH_EVIDENCE_READ_FAILED','verification',error?.code)}
    const result=evaluateSolution({metric,baseline:evidence?.baseline,after:evidence?.after,
      workStartedAt:row.work_started_at,workCompletedAt:row.work_completed_at})
    const transitioned=await transition({id,admin,expected:'awaiting_verification',
      next:'evidence_recorded',verification:result})
    return Object.freeze({...transitioned,verification:result})
  }
  async function close({id,admin,note}) {
    const row=await get({id,admin})
    if (row.status!=='evidence_recorded') throw actionError('GROWTH_ACTION_STATE_CONFLICT','verification_close')
    const next=RESULTS[row.verification?.result]
    if (!next) throw actionError('GROWTH_INVALID_VERIFICATION','verification_close')
    return transition({id,admin,expected:'evidence_recorded',next,note})
  }
  async function cancel({id,admin,note}) {
    const row=await get({id,admin})
    if (!['approved','in_progress','awaiting_verification','evidence_recorded'].includes(row.status))
      throw actionError('GROWTH_ACTION_STATE_CONFLICT','action_cancel')
    return transition({id,admin,expected:row.status,next:'cancelled',note})
  }
  return Object.freeze({propose,get,list,decide,begin,submitForVerification,
    recordVerification,close,cancel})
}

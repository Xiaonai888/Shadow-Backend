import { ReferralError } from './referralPolicy.service.js'
// Exact Batch 03/04 function signatures. No dynamic SQL from HTTP, no grants.
// executor(name, namedArgs) returns a normalized scalar / row / row array and
// throws on SQL failure. It must be a trusted server adapter, NOT public RPC.
// Mutations requiring other wallet operations must use one DB transaction.
const F = Object.freeze({
  enabled:'shadow_referral_require_enabled_v1', code:'shadow_referral_ensure_code_v1', bind:'shadow_referral_bind_v1',
  overview:'shadow_referral_overview_v1', readers:'shadow_referral_readers_page_v1', history:'shadow_referral_history_page_v1',
  rewards:'shadow_referral_rewards_page_v1', withdrawals:'shadow_referral_withdrawals_page_v1',
  adminWithdrawals:'shadow_referral_admin_withdrawals_page_v1', request:'shadow_referral_request_withdrawal_v1',
  resolve:'shadow_referral_resolve_withdrawal_v1',
})
function row(value) {
  const r = Array.isArray(value) ? (value.length===1 ? value[0] : null) : value
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return r
}
// Return only public fields; never expose bank snapshots, internal note, request keys.
export function withdrawalView(value) {
  const r = row(value)
  const {id,diamonds,amount_usd,status,requested_at,resolved_at} = r
  return {id,diamonds,amount_usd,status,requested_at,resolved_at}
}
export function createReferralRepository(executor) {
  if (typeof executor !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503)
  const call = (method,args={}) => executor(F[method],args)
  return Object.freeze({
    requireEnabled:()=>call('enabled'),
    ensureCode:user=>call('code',{p_user:user}),
    bind:(reader,code)=>call('bind',{p_reader:reader,p_code:code}).then(row),
    overview:user=>call('overview',{p_user:user}).then(row),
    readers:(user,page)=>call('readers',{p_user:user,p_page:page}),
    history:(user,page,kind)=>call('history',{p_user:user,p_page:page,p_kind:kind}),
    rewards:(user,page)=>call('rewards',{p_user:user,p_page:page}),
    withdrawals:(user,page)=>call('withdrawals',{p_user:user,p_page:page}),
    adminWithdrawals:(page,status)=>call('adminWithdrawals',{p_page:page,p_status:status}),
    request:({user,key,diamonds,usdPerDiamond,profile})=>call('request',{p_user:user,p_request_key:key,p_diamonds:diamonds,p_usd_per_diamond:usdPerDiamond,p_profile:profile}).then(withdrawalView),
    resolve:({user,id,target,actor,reference=null,note=null})=>call('resolve',{p_user:user,p_request:id,p_target:target,p_actor:actor,p_payment_reference:reference,p_note:note}).then(withdrawalView),
  })
}

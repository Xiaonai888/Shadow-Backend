import { ReferralError, pageNumber, requireUuid } from './referralPolicy.service.js'
const functions=Object.freeze({readers:'shadow_referral_admin_readers_v1',income:'shadow_referral_admin_income_v1',settings:'shadow_referral_admin_settings_v1',overview:'shadow_referral_admin_overview_v1',risk:'shadow_referral_admin_risk_review_v1'})
export function reportMonth(value,now=new Date()){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit'}).formatToParts(now)
 const current=parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value
 if(typeof value!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)||value.startsWith('0000')||value>current)throw new ReferralError('REFERRAL_ADMIN_MONTH_INVALID')
 return value
}
export function reportStatus(value='all'){if(!['all','active','expired'].includes(value))throw new ReferralError('REFERRAL_ADMIN_FILTER_INVALID');return value}
function object(value){const r=Array.isArray(value)&&value.length===1?value[0]:value;if(!r||typeof r!=='object'||Array.isArray(r))throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503);return r}
function page(value,p){const r=object(value);if(r.page!==p||r.pageSize!==10||!Array.isArray(r.items)||r.items.length>10||typeof r.mayHaveNext!=='boolean')throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503);return r}
// Trusted private executor only; Batch 10 revokes public/service_role RPC access.
export function createReferralAdminReportRepository(execute){
 if(typeof execute!=='function')throw new ReferralError('REFERRAL_NOT_READY',503)
 const call=(k,args={})=>execute(functions[k],args)
 return Object.freeze({
  async readers(p=1,search='',status='all'){p=pageNumber(p);if(typeof search!=='string'||(search!==''&&!/^(?:[A-Z0-9]{8,32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(search)))throw new ReferralError('REFERRAL_ADMIN_SEARCH_INVALID');return page(await call('readers',{p_page:p,p_search:search,p_status:reportStatus(status)}),p)},
  async income(month,p=1){p=pageNumber(p);month=reportMonth(month);const r=page(await call('income',{p_month:month,p_page:p}),p);if(r.month!==month||r.reportBasis!=='unlock_month_cumulative_reversals'||!r.summary)throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503);return r},
  async settings(){return object(await call('settings'))},async overview(){return object(await call('overview'))},
  async risk(reader){return object(await call('risk',{p_reader:requireUuid(reader)}))},
 })
}

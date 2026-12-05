import { ReferralError, requireReady, requireUuid, pageNumber } from './referralPolicy.service.js'
import { createReferralAdminReportRepository, reportStatus } from './referralAdminReportRepository.service.js'
import { resolveReferralAdminSearch } from './referralAdminSearch.service.js'
import { buildReferralIncomeExport } from './referralAdminExport.service.js'
// Explicit server-owned readiness, shared permission adapter, no new cache.
// Read-only reporting remains separate from payment management and mutations.
export function createReferralAdminReportingService({ready=false,authorizeAdmin,execute,resolveUsername,queryExport}={}){
 async function admin(context,permission){requireReady(ready);if(typeof authorizeAdmin!=='function')throw new ReferralError('REFERRAL_NOT_READY',503);const a=await authorizeAdmin(context,permission);if(a?.authorized!==true)throw new ReferralError('REFERRAL_FORBIDDEN',403);return requireUuid(a.userId)}
 const repo=()=>createReferralAdminReportRepository(execute)
 return Object.freeze({
  async readers(context,{page=1,search='',status='all'}={}){const actor=await admin(context,'referral.readers.read');const p=pageNumber(page);status=reportStatus(status);const s=await resolveReferralAdminSearch(search,{context,actor,resolveUsername});if(!s.found)return {items:[],page:p,pageSize:10,mayHaveNext:false};return repo().readers(p,s.search,status)},
  async income(context,{month,page=1}={}){await admin(context,'referral.income.read');return repo().income(month,page)},
  async overview(context){await admin(context,'referral.readers.read');return repo().overview()},
  async settings(context){await admin(context,'referral.settings.read');return repo().settings()},
  async risk(context,reader){await admin(context,'referral.risk.read');return repo().risk(reader)},
  async exportIncome(context,month){const actor=await admin(context,'referral.income.export');return buildReferralIncomeExport({month,query:queryExport,context,actor})},
 })
}

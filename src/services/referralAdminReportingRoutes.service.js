import { ReferralError } from './referralPolicy.service.js'
import { queryFields, referralHandler, requireMethods } from '../routes/referralHttp.js'
// Register only inside the existing READY admin router, after shared auth/limits.
// Call during integration; this module does not mount any route automatically.
// Export data is JSON for the existing Excel formatter; no new workbook engine.
export function registerReferralAdminReportingRoutes(router,{reporting,security,exportLimit}={}){
 requireMethods(reporting,['readers','income','overview','settings','risk','exportIncome'])
 if(!router||typeof router.get!=='function'||!Array.isArray(security?.adminRead)||security.adminRead.length<3||security.adminRead.some(f=>typeof f!=='function')||typeof exportLimit!=='function')throw new ReferralError('REFERRAL_NOT_READY',503)
 const read=security.adminRead
 router.get('/readers',...read,referralHandler(req=>{const q=queryFields(req,['page','search','status']);return reporting.readers(req,q)}))
 router.get('/income',...read,referralHandler(req=>{const q=queryFields(req,['month','page']);return reporting.income(req,q)}))
 router.get('/overview',...read,referralHandler(req=>{queryFields(req);return reporting.overview(req)}))
 router.get('/settings',...read,referralHandler(req=>{queryFields(req);return reporting.settings(req)}))
 router.get('/risk/:readerId',...read,referralHandler(req=>{queryFields(req);return reporting.risk(req,req.params.readerId)}))
 router.get('/income/export-data',...read,exportLimit,referralHandler(req=>{const q=queryFields(req,['month']);return reporting.exportIncome(req,q.month)}))
 return router
}

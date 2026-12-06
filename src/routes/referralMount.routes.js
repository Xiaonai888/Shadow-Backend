// Single mount point. Until the full transaction/payment adapters are verified,
// expose only the explicitly enabled read preview. Never enable money mutations here.
import { referralPrivateResponse, referralDisabled } from './referralSecurity.middleware.js'
import { queryFields, referralHandler as handle } from './referralHttp.js'
import { ReferralError, requireUuid, pageNumber, historyKind, withdrawalStatus, paged, referralCode } from '../services/referralPolicy.service.js'
import { reportMonth, reportStatus } from '../services/referralAdminReportRepository.service.js'

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export function createReferralReadRpc(db) {
  if (typeof db?.rpc !== 'function') throw new TypeError('Existing Supabase client required')
  return async (action, {user=null,page=1,filter=null,month=null,search=''}={}) => {
    const {data,error} = await db.rpc('shadow_referral_read_server_v1',{
      p_action:action,p_user:user,p_page:page,p_filter:filter,p_month:month,p_search:search,
    })
    if (error) {
      if (error.message==='REFERRAL_DISABLED') throw new ReferralError('REFERRAL_DISABLED',503)
      throw new ReferralError('REFERRAL_OPERATION_FAILED',503)
    }
    if (data===null || typeof data!=='object') throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
    return data
  }
}
function ownerOnly(req,res,next) {
  if (String(req.admin?.role||'').toLowerCase()!=='owner') return res.status(403).json({ok:false,code:'REFERRAL_FORBIDDEN'})
  return next()
}
function object(data) {
  if (!data || typeof data!=='object' || Array.isArray(data)) throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return data
}
function reportPage(data,page) {
  const r=object(data)
  if(r.page!==page||r.pageSize!==10||!Array.isArray(r.items)||r.items.length>10||typeof r.mayHaveNext!=='boolean') throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return r
}
export function createReferralReadRouters({Router,db,requireUser,requireAdmin,readerLimit,adminLimit,ready=false}={}) {
  const readerRouter=Router(),adminRouter=Router()
  for(const r of [readerRouter,adminRouter]) r.use(referralPrivateResponse)
  if(ready!==true) {
    for(const r of [readerRouter,adminRouter]) r.use(referralDisabled)
    return {readerRouter,adminRouter}
  }
  if([requireUser,requireAdmin,readerLimit,adminLimit].some(f=>typeof f!=='function')) throw new TypeError('Referral auth and rate limit required')
  const read=createReferralReadRpc(db)
  readerRouter.use(requireUser,readerLimit)
  adminRouter.use(requireAdmin,ownerOnly,adminLimit)
  const user=req=>requireUuid(req.user?.user_id)
  readerRouter.get('/overview',handle(async req=>{queryFields(req);return object(await read('overview',{user:user(req)}))}))
  for(const action of ['readers','history','rewards','withdrawals']) {
    readerRouter.get('/'+action,handle(async req=>{
      const q=queryFields(req,action==='history'?['page','kind']:['page'])
      const page=pageNumber(q.page??1)
      return paged(await read(action,{user:user(req),page,filter:action==='history'?historyKind(q.kind??null):null}),page)
    }))
  }
  adminRouter.get('/readers',handle(async req=>{
    const q=queryFields(req,['page','search','status']);const page=pageNumber(q.page??1)
    const s=(q.search??'').trim()
    if(s.startsWith('@')) throw new ReferralError('REFERRAL_USERNAME_SEARCH_NOT_READY',503)
    const search=s===''?'':uuidPattern.test(s)?requireUuid(s):referralCode(s)
    return reportPage(await read('admin_readers',{page,search,filter:reportStatus(q.status??'all')}),page)
  }))
  adminRouter.get('/income',handle(async req=>{
    const q=queryFields(req,['month','page']);const page=pageNumber(q.page??1),month=reportMonth(q.month)
    return reportPage(await read('admin_income',{month,page}),page)
  }))
  for(const action of ['overview','settings']) adminRouter.get('/'+action,handle(async req=>{queryFields(req);return object(await read('admin_'+action))}))
  adminRouter.get('/risk/:readerId',handle(async req=>{queryFields(req);return object(await read('admin_risk',{user:requireUuid(req.params.readerId)}))}))
  adminRouter.get('/withdrawals',handle(async req=>{const q=queryFields(req,['page','status']);const page=pageNumber(q.page??1);return paged(await read('admin_withdrawals',{page,filter:withdrawalStatus(q.status??'open')}),page)}))
  // All other routes (including POST and private payment detail)
  // fail closed; no state-changing function or QR object key is exposed.
  for(const r of [readerRouter,adminRouter]) r.use(referralDisabled)
  return {readerRouter,adminRouter}
}
export function mountReferralRoutes(app,options) {
  const {readerRouter,adminRouter}=createReferralReadRouters(options)
  app.use('/api/referral',readerRouter)
  app.use('/api/admin/referral',adminRouter)
}

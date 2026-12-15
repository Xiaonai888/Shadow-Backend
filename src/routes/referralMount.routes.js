// Single mount point. Until the full transaction/payment adapters are verified,
// Each write group is separately gated. No admin payment transitions here.
import { rateLimit } from 'express-rate-limit'
import { referralPrivateResponse, referralDisabled } from './referralSecurity.middleware.js'
import { bodyFields, queryFields, referralHandler as handle } from './referralHttp.js'
import { ReferralError, requireUuid, pageNumber, historyKind, withdrawalStatus, paged, referralCode, requestKey, diamondAmount } from '../services/referralPolicy.service.js'
import { reportMonth, reportStatus } from '../services/referralAdminReportRepository.service.js'

import { createReferralAtomicTransfer } from '../services/referralReader.service.js'
import { createReferralWelcomeGiftBinding } from '../services/referralWelcomeGiftBinding.service.js'
import { attachReferralRewardDisplay } from '../services/referralRewardDisplay.service.js'
import { registerReferralPrivateQrRoutes } from '../services/referralPrivateQr.service.js'
import { registerReferralOwnerReviewRoutes } from '../services/referralOwnerReview.service.js'
import { registerReferralManualSettlementRoutes } from '../services/referralManualSettlement.service.js'
import { resolveMountedReferralSearch, createReferralIncomeDownload } from '../services/referralAdminCompletion.service.js'

// Search normalization is now shared with referralAdminSearch.service.js.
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
export function createReferralReadRouters({Router,db,requireUser,requireAdmin,readerLimit,adminLimit,readerWriteLimit,ready=false,writesReady=false,withdrawalReady=false,qrReviewReady=process.env.SHADOW_REFERRAL_QR_REVIEW_READY==='true',qrStorage,ownerReviewReady=process.env.SHADOW_REFERRAL_OWNER_REVIEW_READY==='true',ownerReviewAdapters}={}) {
  const readerRouter=Router(),adminRouter=Router()
  for(const r of [readerRouter,adminRouter]) r.use(referralPrivateResponse)
  if(ready!==true) {
    for(const r of [readerRouter,adminRouter]) r.use(referralDisabled)
    return {readerRouter,adminRouter}
  }
  if([requireUser,requireAdmin,readerLimit,adminLimit].some(f=>typeof f!=='function')) throw new TypeError('Referral auth and rate limit required')
  const read=createReferralReadRpc(db)
  adminRouter.use(requireAdmin,ownerOnly,adminLimit)
  const user=req=>requireUuid(req.user?.user_id)
  // This endpoint has an additional policy read. Limit IP traffic before auth,
  // then retain the existing authenticated reader limiter exactly once.
  const overviewIpLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {ok:false,code:'REFERRAL_RATE_LIMITED',message:'Too many requests. Please try again later.'},
  })
  readerRouter.get('/overview', overviewIpLimit, requireUser, readerLimit, handle(async req => {
    queryFields(req)
    const overview = object(await read('overview', {user:user(req)}))
    return attachReferralRewardDisplay(db, overview)
  }))
  // All remaining reader routes retain their original shared middleware.
  readerRouter.use(requireUser,readerLimit)
  for(const action of ['readers','history','rewards','withdrawals']) {
    readerRouter.get('/'+action,handle(async req=>{
      const q=queryFields(req,action==='history'?['page','kind']:['page'])
      const page=pageNumber(q.page??1)
      return paged(await read(action,{user:user(req),page,filter:action==='history'?historyKind(q.kind??null):null}),page)
    }))
  }
  adminRouter.get('/readers',handle(async req=>{
    const q=queryFields(req,['page','search','status']);const page=pageNumber(q.page??1)
    const status=reportStatus(q.status??'all')
    const result=await resolveMountedReferralSearch(db,q.search??'')
    if(!result.found)return {items:[],page,pageSize:10,mayHaveNext:false}
    return reportPage(await read('admin_readers',{page,search:result.search,filter:status}),page)
  }))
    adminRouter.get('/income/excel',createReferralIncomeDownload({db}))
  adminRouter.get('/income',handle(async req=>{
    const q=queryFields(req,['month','page']);const page=pageNumber(q.page??1),month=reportMonth(q.month)
    return reportPage(await read('admin_income',{month,page}),page)
  }))
  for(const action of ['overview','settings']) adminRouter.get('/'+action,handle(async req=>{queryFields(req);return object(await read('admin_'+action))}))
  adminRouter.get('/risk/:readerId',handle(async req=>{queryFields(req);return object(await read('admin_risk',{user:requireUuid(req.params.readerId)}))}))
  adminRouter.get('/withdrawals',handle(async req=>{const q=queryFields(req,['page','status']);const page=pageNumber(q.page??1);return paged(await read('admin_withdrawals',{page,filter:withdrawalStatus(q.status??'open')}),page)}))
  // Auth and shared read limiter already ran above. Writes get the existing
  // reader-action limiter as well, with strictly allowlisted JSON input.
  if(writesReady===true || withdrawalReady===true) {
    if(typeof readerWriteLimit!=='function') throw new TypeError('Referral write limiter required')
    const rpc=async(name,args)=>{
      const {data,error}=await db.rpc(name,args)
      if(error){
        const status={REFERRAL_DISABLED:503,REFERRAL_ACCOUNT_NOT_ELIGIBLE:403,REFERRAL_BINDING_NOT_ELIGIBLE:403,REFERRAL_CODE_INVALID:400,REFERRAL_SELF_BIND:400,REFERRAL_ALREADY_BOUND:409,REFERRAL_EXPLICIT_CONSENT_REQUIRED:400,REFERRAL_PAYMENT_PROFILE_REQUIRED:409,REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE:409,REFERRAL_RECOVERY_PENDING:409,REFERRAL_WITHDRAWAL_ALREADY_OPEN:409,REFERRAL_WITHDRAWAL_REPLAY_MISMATCH:409,REFERRAL_WITHDRAWAL_INVALID_TRANSITION:409,REFERRAL_WITHDRAWAL_NOT_FOUND:404,REFERRAL_MINIMUM_WITHDRAWAL_10_USD:400,REFERRAL_WITHDRAWAL_EXACT_CENTS_REQUIRED:400,REFERRAL_INVALID_CONVERSION_RATE:503}
        if(Object.hasOwn(status,error.message))throw new ReferralError(error.message,status[error.message])
        throw new ReferralError('REFERRAL_OPERATION_FAILED',503)
      }
      return object(data)
    }
    const identity=(req,action,code=null,consent=false)=>rpc('shadow_referral_identity_server_v1',{p_user:user(req),p_action:action,p_code:code,p_consent:consent})
    const payment=(req,action,params={})=>rpc('shadow_referral_reader_payment_server_v1',{p_user:user(req),p_action:action,p_request_key:null,p_diamonds:null,p_request:null,...params})
    if(writesReady===true){
      const transfer=createReferralAtomicTransfer(db)
      const bindWelcomeGift=createReferralWelcomeGiftBinding(db)
      readerRouter.post('/code',readerWriteLimit,handle(async req=>{queryFields(req);bodyFields(req,[]);const result=await identity(req,'code');return {code:referralCode(result.code)}}))
      readerRouter.post('/bind',readerWriteLimit,handle(async req=>{queryFields(req);const b=bodyFields(req,['code','consent'],['code','consent']);if(b.consent!==true)throw new ReferralError('REFERRAL_EXPLICIT_CONSENT_REQUIRED');return bindWelcomeGift({userId:user(req),code:b.code,consent:true})}))
      readerRouter.post('/transfer',readerWriteLimit,handle(req=>{queryFields(req);const b=bodyFields(req,['diamonds','key'],['diamonds','key']);return transfer({userId:user(req),diamonds:b.diamonds,requestKey:b.key})}))
    }
    if(withdrawalReady===true){
      readerRouter.get('/payment/terms',handle(req=>{queryFields(req);return payment(req,'terms')}))
      readerRouter.post('/withdrawals',readerWriteLimit,handle(req=>{queryFields(req);const b=bodyFields(req,['diamonds','key'],['diamonds','key']);return payment(req,'request',{p_request_key:requestKey(b.key),p_diamonds:diamondAmount(b.diamonds).text})}))
      readerRouter.post('/withdrawals/:id/cancel',readerWriteLimit,handle(req=>{queryFields(req);bodyFields(req,[]);return payment(req,'cancel',{p_request:requireUuid(req.params.id)})}))
    }
  }
  if(qrReviewReady===true) registerReferralPrivateQrRoutes({readerRouter,adminRouter,db,readerWriteLimit,storage:qrStorage})
   if(qrReviewReady===true && ownerReviewReady===true) registerReferralOwnerReviewRoutes({...ownerReviewAdapters,adminRouter,db,storage:qrStorage})
  // Independent switch: off by default. Keep owner recovery accessible even
  // when new withdrawal requests are disabled. The adapter checks PIN/safe mode.
  if(qrReviewReady===true && ownerReviewReady===true && process.env.SHADOW_REFERRAL_MANUAL_SETTLEMENT_READY==='true') {
    registerReferralManualSettlementRoutes({adminRouter,db,ready:true})
  }
  // All remaining routes fail closed.
  for(const r of [readerRouter,adminRouter]) r.use(referralDisabled)
  return {readerRouter,adminRouter}
}
export function mountReferralRoutes(app,options) {
  const {readerRouter,adminRouter}=createReferralReadRouters(options)
  app.use('/api/referral',readerRouter)
  app.use('/api/admin/referral',adminRouter)
}

import { rateLimit } from 'express-rate-limit'
import { bodyFields, queryFields, referralHandler as handle, requireMethods } from './referralHttp.js'
import { requireUuid } from '../services/referralPolicy.service.js'

export function registerReferralReaderRoutes(router,{reader,withdrawal,security}) {
  requireMethods(reader,['overview','ensureCode','bind','readers','history','rewards','transfer'])
  requireMethods(withdrawal,['request','history','cancel'])
  const read=security.readerRead,write=security.readerWrite
  // Pre-auth IP protection; keep the injected account/permission/CSRF chain intact.
  // Share separate read/write budgets across this router, independent of route IDs.
  const ipOptions={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'REFERRAL_RATE_LIMITED'}}
  const readIpLimit=rateLimit({...ipOptions,limit:120})
  const writeIpLimit=rateLimit({...ipOptions,limit:30})
  router.get('/overview',readIpLimit,...read,handle(req=>{queryFields(req);return reader.overview(req)}))
  // Code creation is a write, even though subsequent calls reuse the same code.
  router.post('/code',writeIpLimit,...write,handle(req=>{queryFields(req);bodyFields(req,[]);return reader.ensureCode(req)}))
  router.post('/bind',writeIpLimit,...write,handle(req=>{queryFields(req);const {code,consent}=bodyFields(req,['code','consent'],['code','consent']);return reader.bind(req,{code,consent})}))
  router.get('/readers',readIpLimit,...read,handle(req=>{const q=queryFields(req,['page']);return reader.readers(req,q.page??1)}))
  router.get('/history',readIpLimit,...read,handle(req=>{const q=queryFields(req,['page','kind']);return reader.history(req,q.page??1,q.kind??null)}))
  router.get('/rewards',readIpLimit,...read,handle(req=>{const q=queryFields(req,['page']);return reader.rewards(req,q.page??1)}))
  router.post('/transfer',writeIpLimit,...write,handle(req=>{queryFields(req);const {diamonds,key}=bodyFields(req,['diamonds','key'],['diamonds','key']);return reader.transfer(req,{diamonds,key})}))
  router.get('/withdrawals',readIpLimit,...read,handle(req=>{const q=queryFields(req,['page']);return withdrawal.history(req,q.page??1)}))
  router.post('/withdrawals',writeIpLimit,...write,handle(req=>{queryFields(req);const {diamonds,key}=bodyFields(req,['diamonds','key'],['diamonds','key']);return withdrawal.request(req,{diamonds,key})}))
  router.post('/withdrawals/:id/cancel',writeIpLimit,...write,handle(req=>{queryFields(req);bodyFields(req,[]);return withdrawal.cancel(req,requireUuid(req.params.id))}))
  return router
}

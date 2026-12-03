import express from 'express'
import { requireUser } from '../middleware/user.middleware.js'
import { requireAdmin } from '../middleware/auth.middleware.js'
import { createRateLimit as createIpLimiter, createRateLimit as createRateLimiter } from '../middleware/rateLimit.middleware.js'
import { initAuthorBookProof, finalizeAuthorBookProof, viewBookShippingProof, viewAdminBookShippingProof } from '../controllers/authorStoreBookProof.controller.js'

const router = express.Router()
const writeIpLimit = createIpLimiter({ key:'book-private-shipping-proof-write-ip',windowMs:60*1000,max:30 })
const readIpLimit = createIpLimiter({ key:'book-private-shipping-proof-read-ip',windowMs:60*1000,max:90 })
const initLimit = createRateLimiter({key:'book-private-shipping-proof-init',windowMs:60*60*1000,max:12,identity:req=>req.user?.user_id})
const finalizeLimit = createRateLimiter({key:'book-private-shipping-proof',windowMs:60*60*1000,max:24,identity:req=>req.user?.user_id})
const readLimit = createRateLimiter({key:'book-private-shipping-proof-read',windowMs:60*1000,max:60,identity:req=>req.user?.user_id})
const adminReadIpLimit = createIpLimiter({key:'book-private-shipping-proof-admin-read-ip',windowMs:60*1000,max:60})
const adminReadLimit = createRateLimiter({key:'book-private-shipping-proof-admin-read',windowMs:60*1000,max:30,identity:req=>req.admin?.admin_id || req.admin?.id || req.admin?.email})
function requireJson(req,res,next) {
  if (!req.is('application/json')) return res.status(415).json({ok:false,message:'Direct shipping proof requires JSON metadata'})
  return next()
}
router.post('/book-holds/:holdId/proof-upload/init',writeIpLimit,requireUser,initLimit,requireJson,initAuthorBookProof)
router.post('/book-holds/:holdId/proof-upload/finalize',writeIpLimit,requireUser,finalizeLimit,requireJson,finalizeAuthorBookProof)
router.post('/book-holds/:holdId/proof-upload',writeIpLimit,requireUser,(req,res)=>res.status(410).json({ok:false,code:'LEGACY_MEDIA_UPLOAD_DISABLED',message:'Refresh the application to upload shipping proof directly to Cloudflare.'}))
router.get('/book-holds/:holdId/proofs/:proofId',readIpLimit,requireUser,readLimit,viewBookShippingProof)
router.get('/admin/books/holds/:holdId/proofs/:proofId',adminReadIpLimit,requireAdmin,adminReadLimit,viewAdminBookShippingProof)
export default router

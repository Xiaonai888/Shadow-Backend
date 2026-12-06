import {registerSellerAdminStatusRoute} from './sellerAdminStatusRuntime.routes.js'

// Admin writes are independent of reader catalog/tracking. Explicit master,
// read and write gates are all required. Use exact HTTPS Admin origins only.
export function sellerAdminWriteReady({ready=false,adminReady=false,adminStatusReady=false}={}) {
 return ready===true && adminReady===true && adminStatusReady===true
}
export function createSellerAdminWriteGuard(origins) {
 if(!Array.isArray(origins)||!origins.length||origins.some(v=>{try{const u=new URL(v);return u.origin!==v||u.protocol!=='https:'}catch{return true}}))throw new TypeError('Exact HTTPS admin origins required')
 const allowed=new Set(origins)
 return (req,res,next)=>{
  if(typeof req.headers?.origin!=='string'||!allowed.has(req.headers.origin))return res.status(403).json({ok:false,code:'SELLER_ORIGIN_DENIED'})
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))return res.status(415).json({ok:false,code:'SELLER_INVALID_BODY'})
  return next()
 }
}
export function registerSellerAdminModeration(router,options={}) {
 if(!sellerAdminWriteReady(options))return
 const {db,requireAdmin,adminWriteLimit,adminOrigins}=options
 registerSellerAdminStatusRoute(router,{ready:true,db,requireAdmin,adminWriteLimit,writeGuard:createSellerAdminWriteGuard(adminOrigins)})
}

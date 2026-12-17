import {createSellerPicker} from '../services/sellerPicker.service.js'
import {sellerHandler,sellerQuery,sellerBody,sellerDisabled} from './sellerHttp.js'
import {SellerError,sellerUuid} from '../services/sellerPolicy.service.js'
import {createSellerStoryCatalogRpc} from '../services/sellerStoryCatalogRpc.service.js'
import {createSellerPublicRpc} from '../services/sellerPublicRpc.service.js'
import {createSellerGuestClickRpc} from '../services/sellerGuestClickRpc.service.js'
import {registerSellerGuestClaimRoute} from './sellerGuestClaimRuntime.routes.js'
import {createSellerReaderTrackingRpc} from '../services/sellerReaderTrackingRpc.service.js'
import {createSellerAdminReadRpc} from '../services/sellerAdminReadRpc.service.js'
const getOnly=(req,res,next)=>req.method==='GET'?next():sellerDisabled(req,res)
const actor=req=>{if(req.user?.type!=='reader')throw new SellerError('SELLER_UNAUTHORIZED',401);return sellerUuid(req.user.user_id)}
const viewer=req=>req.headers?.authorization===undefined?null:actor(req)
// An invalid bearer must never be downgraded to guest. Reuse full session auth.
export const optionalSellerReader=requireUser=>(req,res,next)=>req.headers?.authorization===undefined?next():requireUser(req,res,next)
function functions(...f){if(f.some(x=>typeof x!=='function'))throw new TypeError('Existing seller security middleware required')}
// Register before the parent catch-all. All groups disabled unless explicitly
// enabled; caller must apply sellerPrivate and existing shared rate limits.
export function registerSellerRuntimeExtensions(router,{db,requireUser,readerLimit,readerWriteLimit,writeGuard,storyReady=false,publicReady=false,trackingReady=false,codec}={}){
 if(![storyReady,publicReady,trackingReady].some(x=>x===true))return
 functions(requireUser,readerLimit)
 const optional=optionalSellerReader(requireUser)
 if(storyReady===true){
  functions(readerWriteLimit,writeGuard)
  const catalog=createSellerStoryCatalogRpc(db),base='/me/store/:storeId'
  const picker=createSellerPicker(db)
  router.get(base+'/search',getOnly,requireUser,readerLimit,sellerHandler(req=>{
   const user=actor(req),id=req.params.storeId
   if(Object.hasOwn(req.query??{},'mode')){
    return picker.read(user,id,sellerQuery(req,['mode','kind','page','keyword','storyId']))
   }
   return catalog.searchBooks(user,id,sellerQuery(req,['keyword','language']))
  }))
  router.put(base+'/books',writeGuard,requireUser,readerWriteLimit,sellerHandler(req=>{
   sellerQuery(req)
   const user=actor(req),id=req.params.storeId
   if(Object.hasOwn(req.body??{},'storyIds')){
    return picker.add(user,id,sellerBody(req,['storyIds'],['storyIds']).storyIds)
   }
   return catalog.saveBook(user,id,sellerBody(req,['storyId','description','storyLength','displayOrder','categoryIds'],['storyId','description','storyLength','categoryIds']))
  }))
 }
 if(publicReady===true){
  const pub=createSellerPublicRpc(db)
  router.get('/stores/:slug',getOnly,optional,readerLimit,sellerHandler(req=>pub.storefront(viewer(req),req.params.slug,sellerQuery(req,['page','category','keyword','language']))))
  router.get('/stores/:slug/books/:storyId',getOnly,optional,readerLimit,sellerHandler(req=>{sellerQuery(req);return pub.bookDetail(viewer(req),req.params.slug,req.params.storyId)}))
 }
 if(trackingReady===true){
  functions(readerWriteLimit,writeGuard)
  const guest=createSellerGuestClickRpc({db,codec}),reader=createSellerReaderTrackingRpc(db)
  // One route for both branches; no duplicate path shadowing, no anonymous
  // downgrade on expired bearer. Authenticated click resumes only.
  router.post('/tracking/click',writeGuard,optional,readerWriteLimit,sellerHandler(async req=>{
   sellerQuery(req);const b=sellerBody(req,['slug','storyId'],['slug','storyId']),id=viewer(req)
   if(id!==null)return reader.resume(id,b)
   if(typeof req.res?.append!=='function')throw new TypeError('Express response required')
   const result=await guest({headers:req.headers,slug:b.slug,storyId:b.storyId})
   if(result.cookieHeader)req.res.append('Set-Cookie',result.cookieHeader)
   return {tracked:result.tracked}
  }))
  registerSellerGuestClaimRoute(router,{ready:true,db,codec,writeGuard,requireUser,readerWriteLimit})
  // No client /tracking/read: the trusted qualified-view hook owns interest.
 }
}
export function registerSellerAdminReadRoutes(router,{ready=false,db,requireAdmin,adminLimit}={}){
 if(ready!==true)return
 functions(requireAdmin,adminLimit)
 const admin=createSellerAdminReadRpc(db)
 const ownerOnly=(req,res,next)=>String(req.admin?.role||'').toLowerCase()==='owner'?next():res.status(403).json({ok:false,code:'SELLER_FORBIDDEN'})
 const read=[getOnly,requireAdmin,ownerOnly,adminLimit]
 router.get('/stores',...read,sellerHandler(req=>admin.list(sellerQuery(req,['page','search','status']))))
 router.get('/stores/:storeId',...read,sellerHandler(req=>{sellerQuery(req);return admin.detail(req.params.storeId)}))
 router.get('/stores/:storeId/actions',...read,sellerHandler(req=>admin.history(req.params.storeId,sellerQuery(req,['page']).page??1)))
 router.get('/stores/:storeId/income',...read,sellerHandler(req=>admin.income(req.params.storeId,sellerQuery(req,['page','month']))))
}

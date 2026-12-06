import {sellerBody,sellerQuery,sellerHandler} from './sellerHttp.js'
import {createSellerGuestClickRpc} from '../services/sellerGuestClickRpc.service.js'

// Register only in the final, explicitly gated Seller mount, before its
// catch-all deny handler. Reuse existing origin guard and abuse middleware.
// Parent router must already apply sellerPrivate (no-store, noindex).
export function registerSellerGuestClickRoute(router,{ready=false,db,codec,writeGuard,guestWriteLimit}={}) {
  if(ready!==true)return false
  if(typeof router?.post!=='function'||typeof writeGuard!=='function'||typeof guestWriteLimit!=='function')throw new TypeError('Seller guest route security required')
  const click=createSellerGuestClickRpc({db,codec})
  router.post('/tracking/click',writeGuard,guestWriteLimit,sellerHandler(async req=>{
    sellerQuery(req)
    const body=sellerBody(req,['slug','storyId'],['slug','storyId'])
    // Express res is accessed by the request; append rather than overwrite
    // Set-Cookie from other existing middleware.
    if(typeof req.res?.append!=='function')throw new TypeError('Express response required')
    const result=await click({headers:req.headers,slug:body.slug,storyId:body.storyId})
    if(result.cookieHeader)req.res.append('Set-Cookie',result.cookieHeader)
    return {tracked:result.tracked}
  }))
  return true
}

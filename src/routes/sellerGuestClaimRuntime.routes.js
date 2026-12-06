import {sellerBody,sellerQuery,sellerHandler} from './sellerHttp.js'
import {SellerError} from '../services/sellerPolicy.service.js'
import {createSellerGuestClaimRpc} from '../services/sellerGuestClaimRpc.service.js'
// Register only in final Seller mount, behind sellerPrivate and before deny.
// Existing origin and session verification, no new login or token validation.
export function registerSellerGuestClaimRoute(router,{ready=false,db,codec,writeGuard,requireUser,readerWriteLimit}={}) {
  if(ready!==true)return false
  if(typeof router?.post!=='function'||[writeGuard,requireUser,readerWriteLimit].some(x=>typeof x!=='function'))throw new TypeError('Seller claim route security required')
  const claim=createSellerGuestClaimRpc({db,codec})
  router.post('/tracking/claim',writeGuard,requireUser,readerWriteLimit,sellerHandler(req=>{
    sellerQuery(req)
    const body=sellerBody(req,['storyId'],['storyId'])
    if(req.user?.type!=='reader'||!req.user.user_id)throw new SellerError('SELLER_UNAUTHORIZED',401)
    return claim({userId:req.user.user_id,storyId:body.storyId,headers:req.headers})
  }))
  return true
}

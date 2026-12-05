import {sellerBody,sellerQuery,sellerPrivate,sellerDisabled,sellerHandler as handle,requireSellerMethods} from './sellerHttp.js'
// Separate unmounted router, proposed /api/seller. Keep public click POST
// subject to IP/session abuse controls and origin/CSRF protection. No GET writes.
// Claim runs after authenticated login via the existing session continuity adapter.
// No payment, refund, or activation endpoints; those are internal only.
export function createSellerOperationsRouter({Router,ready=false,attribution,finance,middleware}={}){
  if(typeof Router!=='function')throw new TypeError('Existing Express Router required')
  const r=Router();r.use(sellerPrivate)
  if(ready!==true){r.use(sellerDisabled);return r}
  requireSellerMethods(attribution,['click','claim','recordRead']);requireSellerMethods(finance,['overview','history'])
  const keys=['guestWriteLimit','optionalReaderAuth','guestSessionGuard','ownerIpLimit','readerAuth','ownerReadLimit','ownerWriteLimit','writeGuard']
  if(!middleware||keys.some(k=>typeof middleware[k]!=='function'))throw new TypeError('Seller operations security middleware incomplete')
  const m=middleware,guest=[m.guestWriteLimit,m.optionalReaderAuth,m.guestSessionGuard,m.writeGuard],read=[m.ownerIpLimit,m.readerAuth,m.ownerReadLimit],write=[m.ownerIpLimit,m.readerAuth,m.ownerWriteLimit,m.writeGuard]
  r.post('/tracking/click',...guest,handle(req=>{sellerQuery(req);return attribution.click(req,sellerBody(req,['slug','storyId'],['slug','storyId']))}))
  r.post('/tracking/claim',...write,handle(req=>{sellerQuery(req);return attribution.claim(req,sellerBody(req,['storyId'],['storyId']))}))
  r.post('/tracking/read',...write,handle(req=>{sellerQuery(req);return attribution.recordRead(req,sellerBody(req,['slug','storyId','episodeId'],['slug','storyId','episodeId']))}))
  r.get('/me/finance',...read,handle(req=>{sellerQuery(req);return finance.overview(req)}))
  r.get('/me/finance/history',...read,handle(req=>finance.history(req,sellerQuery(req,['page']).page??1)))
  return r
}

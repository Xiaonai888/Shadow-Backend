import {sellerPrivate,sellerDisabled,sellerHandler,sellerQuery} from './sellerHttp.js'
import {createSellerReadRpc} from '../services/sellerReadRpc.service.js'
import {SellerError,sellerUuid,sellerPage} from '../services/sellerPolicy.service.js'
// Read-only preview. All other routes, including admin, remain disabled.
export function createSellerReadRouters({Router,db,requireUser,readerLimit,ready=false}={}){
 if(typeof Router!=='function')throw new TypeError('Existing Express Router required')
 const readerRouter=Router(),adminRouter=Router()
 readerRouter.use(sellerPrivate);adminRouter.use(sellerPrivate);adminRouter.use(sellerDisabled)
 if(ready!==true){readerRouter.use(sellerDisabled);return {readerRouter,adminRouter}}
 if(typeof requireUser!=='function'||typeof readerLimit!=='function')throw new TypeError('Existing reader auth and spam guard required')
 const read=createSellerReadRpc(db)
 const actor=req=>{if(req.user?.type!=='reader')throw new SellerError('SELLER_UNAUTHORIZED',401);return sellerUuid(req.user.user_id)}
 const onlyGet=(req,res,next)=>req.method==='GET'?next():sellerDisabled(req,res)
 readerRouter.get('/me',onlyGet,requireUser,readerLimit,sellerHandler(req=>{sellerQuery(req);return read('overview',actor(req))}))
 readerRouter.get('/me/finance',onlyGet,requireUser,readerLimit,sellerHandler(req=>{sellerQuery(req);return read('finance',actor(req))}))
 readerRouter.get('/me/finance/history',onlyGet,requireUser,readerLimit,sellerHandler(req=>{const q=sellerQuery(req,['page']);return read('history',actor(req),sellerPage(q.page??1))}))
 readerRouter.use(sellerDisabled)
 return {readerRouter,adminRouter}
}
export function mountSellerRoutes(app,options){const {readerRouter,adminRouter}=createSellerReadRouters(options);app.use('/api/seller',readerRouter);app.use('/api/admin/seller',adminRouter)}

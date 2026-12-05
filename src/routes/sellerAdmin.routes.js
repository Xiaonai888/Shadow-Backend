import {sellerBody,sellerQuery,sellerPrivate,sellerDisabled,sellerHandler as handle,requireSellerMethods} from './sellerHttp.js'
// Mount later at /api/admin/seller, only after existing admin permission and
// origin/CSRF/step-up adapters are integrated. No client-provided actor or rate.
export function createSellerAdminRouter({Router,ready=false,admin,middleware}={}){
 if(typeof Router!=='function')throw new TypeError('Existing Express Router required');const r=Router();r.use(sellerPrivate);if(ready!==true){r.use(sellerDisabled);return r}
 requireSellerMethods(admin,['list','detail','history','income','changeStatus'])
 const m=middleware,keys=['ipLimit','adminAuth','adminReadLimit','adminWriteLimit','writeGuard'];if(!m||keys.some(k=>typeof m[k]!=='function'))throw new TypeError('Seller admin security middleware incomplete');const read=[m.ipLimit,m.adminAuth,m.adminReadLimit],write=[m.ipLimit,m.adminAuth,m.adminWriteLimit,m.writeGuard]
 r.get('/stores',...read,handle(req=>admin.list(req,sellerQuery(req,['page','search','status']))))
 r.get('/stores/:storeId',...read,handle(req=>{sellerQuery(req);return admin.detail(req,req.params.storeId)}))
 r.get('/stores/:storeId/actions',...read,handle(req=>admin.history(req,req.params.storeId,sellerQuery(req,['page']).page??1)))
 r.get('/stores/:storeId/income',...read,handle(req=>admin.income(req,req.params.storeId,sellerQuery(req,['month','page']))))
 r.post('/stores/:storeId/status',...write,handle(req=>{sellerQuery(req);return admin.changeStatus(req,req.params.storeId,sellerBody(req,['expected','target','reason'],['expected','target','reason']))}))
 return r
}

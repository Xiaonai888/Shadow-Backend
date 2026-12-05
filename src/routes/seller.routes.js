import {sellerBody,sellerQuery,sellerPrivate,sellerDisabled,sellerHandler as handle,requireSellerMethods} from './sellerHttp.js'
// Unmounted factory. Proposed mount /api/seller. Existing Express app supplies
// verified reader auth, optional auth, IP/account rate limits, origin/CSRF guard.
// Body parser must enforce existing size limit before these routes. No bypasses.
export function createSellerRouter({Router,ready=false,catalog,publicStore,middleware}={}){
  if(typeof Router!=='function')throw new TypeError('Existing Express Router required')
  const r=Router();r.use(sellerPrivate)
  if(ready!==true){r.use(sellerDisabled);return r}
  requireSellerMethods(catalog,['overview','createStore','updateStore','listBooks','listCategories','searchBooks','saveBook','removeBook','saveCategory','removeCategory'])
  requireSellerMethods(publicStore,['storefront','bookDetail'])
  const keys=['publicReadLimit','optionalReaderAuth','ownerIpLimit','readerAuth','ownerReadLimit','ownerWriteLimit','writeGuard']
  if(!middleware||keys.some(k=>typeof middleware[k]!=='function'))throw new TypeError('Seller security middleware incomplete')
  const m=middleware,read=[m.ownerIpLimit,m.readerAuth,m.ownerReadLimit],write=[m.ownerIpLimit,m.readerAuth,m.ownerWriteLimit,m.writeGuard],guest=[m.publicReadLimit,m.optionalReaderAuth]
  const profile=['name','bio','avatarUrl'],book=['storyId','description','storyLength','displayOrder','categoryIds'],category=['categoryId','name','displayOrder']
  r.get('/me',...read,handle(req=>{sellerQuery(req);return catalog.overview(req)}))
  r.post('/me/store',...write,handle(req=>{sellerQuery(req);return catalog.createStore(req,sellerBody(req,['slug',...profile],['slug','name']))}))
  r.put('/me/store/:storeId',...write,handle(req=>{sellerQuery(req);return catalog.updateStore(req,req.params.storeId,sellerBody(req,profile,profile))}))
  r.get('/me/store/:storeId/books',...read,handle(req=>catalog.listBooks(req,req.params.storeId,sellerQuery(req,['page','categoryId']))))
  r.get('/me/store/:storeId/categories',...read,handle(req=>{sellerQuery(req);return catalog.listCategories(req,req.params.storeId)}))
  r.get('/me/store/:storeId/search',...read,handle(req=>catalog.searchBooks(req,req.params.storeId,sellerQuery(req,['keyword','language']))))
  r.put('/me/store/:storeId/books',...write,handle(req=>{sellerQuery(req);return catalog.saveBook(req,req.params.storeId,sellerBody(req,book,['storyId','description','storyLength','categoryIds']))}))
  r.delete('/me/store/:storeId/books/:storyId',...write,handle(req=>{sellerQuery(req);return catalog.removeBook(req,req.params.storeId,req.params.storyId)}))
  r.put('/me/store/:storeId/categories',...write,handle(req=>{sellerQuery(req);return catalog.saveCategory(req,req.params.storeId,sellerBody(req,category,['name']))}))
  r.delete('/me/store/:storeId/categories/:categoryId',...write,handle(req=>{sellerQuery(req);return catalog.removeCategory(req,req.params.storeId,req.params.categoryId)}))
  r.get('/stores/:slug',...guest,handle(req=>publicStore.storefront(req,req.params.slug,sellerQuery(req,['page','category','keyword','language']))))
  r.get('/stores/:slug/books/:storyId',...guest,handle(req=>{sellerQuery(req);return publicStore.bookDetail(req,req.params.slug,req.params.storyId)}))
  return r
}

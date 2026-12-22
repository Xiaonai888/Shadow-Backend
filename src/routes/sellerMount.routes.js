import {rateLimit} from 'express-rate-limit'
import {registerSellerRuntimeExtensions,registerSellerAdminReadRoutes} from './sellerRuntimeExtensions.routes.js'
import {registerSellerAdminModeration} from './sellerAdminModeration.routes.js'
import {sellerPrivate,sellerDisabled,sellerHandler,sellerQuery,sellerBody} from './sellerHttp.js'
import {createSellerReadRpc} from '../services/sellerReadRpc.service.js'
import {createSellerBrowserCapabilities} from '../services/sellerBrowserCapabilities.service.js'
import {sellerAvatarReady} from '../services/sellerAvatarRuntime.service.js'
import {createSellerCatalogRpc} from '../services/sellerCatalogRpc.service.js'
import {SellerError,sellerUuid,sellerPage} from '../services/sellerPolicy.service.js'
// Single mount: existing read/catalog and explicitly gated runtime extensions.
// Only exact configured reader origins may write. No cookies required for owner writes.
export function createSellerWriteGuard(origins){
 if(!Array.isArray(origins)||!origins.length||origins.some(v=>{try{const u=new URL(v);return u.origin!==v||u.protocol!=='https:'}catch{return true}}))throw new TypeError('Exact HTTPS reader origins required')
 const allowed=new Set(origins)
 return (req,res,next)=>{
  const origin=req.headers?.origin
  if (
  typeof origin !== 'string' ||
  !allowed.has(origin)
) {
  let originState = 'NOT_ALLOWED'
  let receivedOrigin = null

  if (typeof origin !== 'string' || !origin) {
    originState = 'MISSING'
  } else if (origin === 'null') {
    originState = 'NULL_ORIGIN'
  } else {
    try {
      const parsed = new URL(origin)

      if (parsed.origin === origin) {
        receivedOrigin = parsed.origin
      } else {
        originState = 'INVALID_ORIGIN'
      }
    } catch {
      originState = 'INVALID_ORIGIN'
    }
  }

  return res.status(403).json({
    ok: false,
    code: 'SELLER_ORIGIN_DENIED',
    diagnostic: {
      version: 'seller-origin-v2',
      stage: 'seller_write_origin',
      originState,
      receivedOrigin
    }
  })
}
  if(['POST','PUT'].includes(req.method)&&!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))return res.status(415).json({ok:false,code:'SELLER_INVALID_BODY'})
  return next()
 }
}
export function createSellerReadRouters({Router,db,requireUser,readerLimit,ready=false,catalogReady=false,readerWriteLimit,readerOrigins,storyReady=false,publicReady=false,trackingReady=false,qualifiedReadReady=false,codec,adminReady=false,requireAdmin,adminLimit,adminStatusReady=false,adminWriteLimit,adminOrigins,referralCapabilities=null}={}){
 if(typeof Router!=='function')throw new TypeError('Existing Express Router required')
 const readerRouter=Router(),adminRouter=Router()
 readerRouter.use(sellerPrivate);adminRouter.use(sellerPrivate)
 // Admin read and moderation are independently gated; both require master/read readiness.
 if(ready===true&&adminReady===true)registerSellerAdminReadRoutes(adminRouter,{ready:true,db,requireAdmin,adminLimit})
 registerSellerAdminModeration(adminRouter,{ready,adminReady,adminStatusReady,db,requireAdmin,adminWriteLimit,adminOrigins})
 
adminRouter.use(sellerDisabled)

const runtimeIpLimit = rateLimit({
  windowMs: 60000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {ok:false,code:'SELLER_RATE_LIMITED'},
})

const runtimeEnabled =
  ready === true &&
  catalogReady === true &&
  storyReady === true &&
  publicReady === true &&
  trackingReady === true &&
  qualifiedReadReady === true &&
  Boolean(codec)

const runtimeOff = Object.freeze({
  ready: false,
  trackingReady: false,
  avatarReady: false,
  walletReady: false,
})

const profileRuntimeEnabled =
  ready === true &&
  catalogReady === true

const readCapabilities = profileRuntimeEnabled
  ? createSellerBrowserCapabilities({
      db,
      profileMounted: profileRuntimeEnabled,
      fullRuntimeMounted: runtimeEnabled,
    })
  : async () => runtimeOff

readerRouter.get(
  '/runtime',
  runtimeIpLimit,
  (req,res,next) => {
    if(req.method !== 'GET'){
      return sellerDisabled(req,res)
    }
    return next()
  },
  sellerHandler(async req => {
  sellerQuery(req)

  const capabilities = await readCapabilities()

  return referralCapabilities
    ? {
        ...capabilities,
        referral: referralCapabilities,
      }
    : capabilities
})
)

if(ready!==true){
  readerRouter.use(sellerDisabled)
  return {readerRouter,adminRouter}
}

 if(typeof requireUser!=='function'||typeof readerLimit!=='function')throw new TypeError('Existing reader auth and spam guard required')
 const read=createSellerReadRpc(db)
 const actor=req=>{if(req.user?.type!=='reader')throw new SellerError('SELLER_UNAUTHORIZED',401);return sellerUuid(req.user.user_id)}
 const onlyGet=(req,res,next)=>req.method==='GET'?next():sellerDisabled(req,res)
 readerRouter.get('/me',onlyGet,requireUser,readerLimit,sellerHandler(req=>{sellerQuery(req);return read('overview',actor(req))}))
 readerRouter.get('/me/finance',onlyGet,requireUser,readerLimit,sellerHandler(req=>{sellerQuery(req);return read('finance',actor(req))}))
 readerRouter.get('/me/finance/history',onlyGet,requireUser,readerLimit,sellerHandler(req=>{const q=sellerQuery(req,['page']);return read('history',actor(req),sellerPage(q.page??1))}))
 if(catalogReady===true){
  if(typeof readerWriteLimit!=='function')throw new TypeError('Existing write spam guard required')
  const writeGuard=createSellerWriteGuard(readerOrigins),catalog=createSellerCatalogRpc(db)
  const readMiddleware=[onlyGet,requireUser,readerLimit],writeMiddleware=[writeGuard,requireUser,readerWriteLimit]
  const store='/me/store/:storeId'

// Dedicated IP budgets for notification reads and writes, before authentication.
const notificationReadIpLimit = rateLimit({
  windowMs: 60000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {ok:false,code:'SELLER_RATE_LIMITED'},
})
const notificationWriteIpLimit = rateLimit({
  windowMs: 60000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {ok:false,code:'SELLER_RATE_LIMITED'},
})

// Store notifications — verified owner only.
async function getNotificationStore(req) {
  const ownerId = actor(req)

  const { data, error } = await db
    .from('shadow_seller_stores_v1')
    .select('id')
    .eq('owner_user_id', ownerId)
    .eq('status', 'active')
    .maybeSingle()

  if (error) {
    throw new SellerError(
      'SELLER_OPERATION_FAILED', 503
    )
  }

  if (!data?.id) {
    throw new SellerError(
      'SELLER_STORE_NOT_AVAILABLE', 404
    )
  }

  return sellerUuid(data.id)
}

// Load Store notifications.
readerRouter.get('/me/notifications', notificationReadIpLimit,
  ...readMiddleware,
  sellerHandler(async req => {
    const query = sellerQuery(req, ['page'])
    const page = sellerPage(query.page ?? 1)
    const storeId = await getNotificationStore(req)
    const size = 20
    const start = (page - 1) * size

    const { data, error } = await db
      .from('shadow_seller_notifications_v1')
      .select(
        'id,type,title,message,is_read,read_at,created_at'
      )
      .eq('store_id', storeId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + size)

    if (error) {
      throw new SellerError(
        'SELLER_OPERATION_FAILED', 503
      )
    }

    const items = data || []

    return {
      items: items.slice(0, size),
      page,
      hasNext: items.length > size,
    }
  })
)

// Mark one notification as read.
readerRouter.put('/me/notifications/:notificationId/read', notificationWriteIpLimit,
  ...writeMiddleware,
  sellerHandler(async req => {
    sellerQuery(req)
    sellerBody(req, [])

    const storeId = await getNotificationStore(req)
    const notificationId = sellerUuid(
      req.params.notificationId
    )

    const { data, error } = await db
      .from('shadow_seller_notifications_v1')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('store_id', storeId)
      .eq('id', notificationId)
      .eq('is_read', false)
      .select('id')
      .maybeSingle()

    if (error) {
      throw new SellerError(
        'SELLER_OPERATION_FAILED', 503
      )
    }

    return {
      updated: Boolean(data),
    }
  })
)
  const createStoreStages = [
  'backend_route',
  'origin_and_content_type',
  'reader_authentication',
  'rate_limit',
  'input_validation',
  'supabase_rpc',
  'rpc_response_validation',
]

function traceCreateStore(req, res, next) {
  const stages = createStoreStages.map(stage => ({
    stage,
    status: 'SKIPPED',
  }))

  let current = -1
  const startedAt = Date.now()

  req.sellerCreateStep = name => {
    const index = createStoreStages.indexOf(name)

    if (index <= current) return

    if (current >= 0) {
      stages[current].status = 'PASS'
    }

    current = index
    stages[current].status = 'RUNNING'
  }

  req.sellerCreateStep('backend_route')

  const originalJson = res.json

  res.json = function (body) {
    if (
      body &&
      typeof body === 'object' &&
      !Array.isArray(body)
    ) {
      const success =
        body.ok === true &&
        res.statusCode >= 200 &&
        res.statusCode < 300

      if (current >= 0) {
        stages[current].status =
          success ? 'PASS' : 'FAIL'
      }

      const diagnostic = {
        ...body.diagnostic,
        version: 'seller-create-trace-v1',
        stage: createStoreStages[current],
        httpStatus: res.statusCode,
        code: body.code || null,
        durationMs: Date.now() - startedAt,
        stages,
      }

      return originalJson.call(this, {
        ...body,
        diagnostic,
      })
    }

    return originalJson.call(this, body)
  }

  next()
}

const createStoreStep = name =>
  (req, res, next) => {
    req.sellerCreateStep?.(name)
    next()
  }

readerRouter.post(
  '/me/store',

  traceCreateStore,

  createStoreStep('origin_and_content_type'),
  writeGuard,

  createStoreStep('reader_authentication'),
  requireUser,

  createStoreStep('rate_limit'),
  readerWriteLimit,

  createStoreStep('input_validation'),

  sellerHandler(req => {
    sellerQuery(req)

    return catalog.createStore(
      actor(req),
      sellerBody(
        req,
        ['slug', 'name', 'bio', 'avatarUrl'],
        ['slug', 'name']
      ),
      req.sellerCreateStep
    )
  })
)
  readerRouter.put(store,...writeMiddleware,sellerHandler(req=>{sellerQuery(req);return catalog.updateStore(actor(req),req.params.storeId,sellerBody(req,['name','bio','avatarUrl'],['name','bio','avatarUrl']))}))
  readerRouter.get(store+'/avatar-library',...readMiddleware,sellerHandler(async req=>{
   if(!sellerAvatarReady())throw new SellerError('SELLER_AVATAR_NOT_READY',503)
   const q=sellerQuery(req,['page']),page=sellerPage(q.page??1)
   if(page>12)throw new SellerError('SELLER_INVALID_PAGE')
   const {data,error}=await db.rpc('shadow_seller_avatar_library_server_v1',{
    p_user:actor(req),p_store:sellerUuid(req.params.storeId),p_page:page
   })
   if(error){
    const statuses={SELLER_DISABLED:503,SELLER_FORBIDDEN:403,SELLER_STORE_NOT_AVAILABLE:404,SELLER_INVALID_INPUT:400}
    const code=Object.hasOwn(statuses,error.message)?error.message:'SELLER_AVATAR_NOT_READY'
    throw new SellerError(code,statuses[code]??503)
   }
   if(data?.page!==page||!Array.isArray(data.items)||data.items.length>(page===12?1:9)||
    !Number.isInteger(data.total)||data.total<0||data.total>100||typeof data.hasNext!=='boolean')
    throw new SellerError('SELLER_OPERATION_FAILED',503)
   return data
  }))
  readerRouter.get(store+'/books',...readMiddleware,sellerHandler(req=>{const q=sellerQuery(req,['page','categoryId']);return catalog.listBooks(actor(req),req.params.storeId,q)}))
  readerRouter.get(store+'/categories',...readMiddleware,sellerHandler(req=>{sellerQuery(req);return catalog.listCategories(actor(req),req.params.storeId)}))
  readerRouter.put(store+'/categories',...writeMiddleware,sellerHandler(req=>{sellerQuery(req);return catalog.saveCategory(actor(req),req.params.storeId,sellerBody(req,['categoryId','name','displayOrder'],['name']))}))
  readerRouter.delete(store+'/categories/:categoryId',...writeMiddleware,sellerHandler(req=>{sellerQuery(req);return catalog.removeCategory(actor(req),req.params.storeId,req.params.categoryId)}))
  readerRouter.delete(store+'/books/:storyId',...writeMiddleware,sellerHandler(req=>{sellerQuery(req);return catalog.removeBook(actor(req),req.params.storeId,req.params.storyId)}))
  // Story catalog uses the same verified origin and session guards.
 }
 // Extensions register before the catch-all; never enable story writes
 // without catalog readiness. No client read proof or money mutations.
 const storyEnabled=catalogReady===true&&storyReady===true
 const writeGuard=storyEnabled||trackingReady===true?createSellerWriteGuard(readerOrigins):undefined
 registerSellerRuntimeExtensions(readerRouter,{db,requireUser,readerLimit,readerWriteLimit,writeGuard,storyReady:storyEnabled,publicReady,trackingReady,codec})
 // Only publish UI hints when actual runtime routes and verified guest codec
 // are mounted. Apply a dedicated IP budget before the public capability read.
 
 readerRouter.use(sellerDisabled)
 return {readerRouter,adminRouter}
}
export function mountSellerRoutes(app,options){const {readerRouter,adminRouter}=createSellerReadRouters(options);app.use('/api/seller',readerRouter);app.use('/api/admin/seller',adminRouter)}


import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {requireAdminSession} from '../middleware/adminPermission.middleware.js'
import {AutoPostError} from '../services/adminAutoPost/validation.service.js'
// Factory only; the startup readiness gate controls activation.
export function createAdminAutoPostRouter(service){
  if(!service?.list||!service?.destinations||!service?.create||!service?.action||!service?.config||!service?.history)throw new TypeError('AAP_ROUTES_DEPENDENCIES')
  const router=express.Router()
  const options={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AAP_RATE_LIMIT'}}
  const key=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
  // Shared IP budget runs exactly once before authentication on each route.
  const edge=rateLimit({...options,limit:60})
  const reads=rateLimit({...options,limit:30,keyGenerator:key})
  const writes=rateLimit({...options,limit:10,keyGenerator:key})
  router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');return next()})
  const requireAutoPostPermission=(req,res,next)=>req.admin?.has_all_permissions===true?next():res.status(403).json({ok:false,code:'AAP_PERMISSION_REQUIRED'})
  const handle=(fn,status=200)=>async(req,res)=>{try{const data=await fn(req);return res.status(status).json({...data,ok:true})}catch(error){const known=error instanceof AutoPostError&&/^AAP_[A-Z0-9_]{1,100}$/.test(error.code)&&[400,403,404,409,413,415,422,429,503].includes(error.status);const code=known?error.code:'AAP_REQUEST_FAILED';if(!known||error.status>=500)console.error('ADMIN_AUTO_POST_ERROR',code);return res.status(known?error.status:500).json({ok:false,code,message:code})}}
  router.get('/',edge,requireAdminSession,requireAutoPostPermission,reads,handle(req=>service.list({...req.query,...(req.query.day===''?{day:null}:{})})))
  router.get('/destinations',edge,requireAdminSession,requireAutoPostPermission,reads,handle(req=>service.destinations(req.query)))
  router.post('/',edge,requireAdminSession,requireAutoPostPermission,writes,handle(req=>service.create(req.admin.admin_id,req.body),201))
  for(const action of ['reschedule','cancel','retry'])router.post(`/${action}`,edge,requireAdminSession,requireAutoPostPermission,writes,handle(req=>service.action(req.admin.admin_id,action,req.body)))
  router.get('/config',edge,requireAdminSession,requireAutoPostPermission,reads,handle(()=>service.config()))
  router.get('/history',edge,requireAdminSession,requireAutoPostPermission,reads,handle(req=>service.history(req.query)))
  // Preserve protection for unmatched requests without double-counting matched routes.
  router.use(edge,requireAdminSession,requireAutoPostPermission)
  return router
}

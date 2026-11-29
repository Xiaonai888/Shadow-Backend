import {createTikTokPostingAdminFlow} from './tiktokPostingAdminFlow.service.js'
import {wrapTikTokPostingAdmin} from './tiktokPostingAdminError.service.js'
export function createTikTokPostingAdminRouter({router,rateLimit,ipKeyGenerator,requireAdminSession,verifyAdmin,getIntegration,wake,enabled,accessEnabled,onError=()=>{}}={}){
  if(![router?.get,router?.post,rateLimit,ipKeyGenerator,requireAdminSession].every(fn=>typeof fn==='function'))throw TypeError('SOCIAL_TIKTOK_ADMIN_ROUTER_DEPENDENCIES')
  const flow=createTikTokPostingAdminFlow({getIntegration,verifyAdmin,wake,enabled,accessEnabled})
  const identity=req=>String(req.admin?.admin_id||ipKeyGenerator(req.ip))
  const headers=(req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');return next()}
  const limits={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false}
  const ip=rateLimit({...limits,limit:40}),reads=rateLimit({...limits,limit:20,keyGenerator:identity}),writes=rateLimit({...limits,limit:6,keyGenerator:identity})
  const handle=fn=>wrapTikTokPostingAdmin(fn,{onError})
  router.get('/capabilities',headers,ip,requireAdminSession,reads,handle(flow.capabilities))
  router.post('/preview',headers,ip,requireAdminSession,reads,handle(flow.preview))
  router.post('/approve',headers,ip,requireAdminSession,writes,handle(flow.approve))
  router.get('/history',headers,ip,requireAdminSession,reads,handle(flow.history))
  return router
}

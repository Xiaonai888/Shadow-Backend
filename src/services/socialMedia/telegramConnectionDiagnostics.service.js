import {TelegramCentralConnectionError} from './telegramCentralConnections.service.js'

// This wrapper is exclusively for the existing authenticated Admin registration route.
// No new provider requests, writes to publishing settings or client-controlled attempt IDs.
async function safe(work){try{return await work()}catch{return null}}
export function createTelegramConnectionDiagnostics({service,diagnostics=null}={}){
  if(typeof service?.register!=='function')throw new TypeError('TELEGRAM_DIAGNOSTICS_DEPENDENCIES')
  return async function register(req){
    if(req?.admin?.has_all_permissions!==true)throw new TelegramCentralConnectionError('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
    const language=req.params?.language,body=req.body
    if(!diagnostics)return service.register(language,body)
    const id=await safe(()=>diagnostics.begin({actorId:req.admin.admin_id,platform:'telegram',operation:'connect'}))
    if(!id)return service.register(language,body)
    const events=[{stage:'admin_authentication',status:'success',source:'admin'},{stage:'admin_permission',status:'success',source:'admin'}]
    let partial=false,saved=false
    function observeStage(event){
      if(event.stage==='verify_destination'&&event.status==='partial')partial=true
      if(event.stage==='save_connections'&&event.status==='success')saved=true
      events.push(event)
    }
    async function finish(status){
      // Fixed small group; no detached jobs. Writer itself bounds each DB request.
      for(let i=0;i<events.length;i+=4)await Promise.all(events.slice(i,i+4).map(event=>safe(()=>diagnostics.record(id,event))))
      await safe(()=>diagnostics.setStatus(id,status))
    }
    try{
      const result=await service.register(language,body,{observeStage})
      // Do not report success when the save stage was not observed.
      if(saved)await finish(partial?'partial':'success')
      else await finish('failed')
      return result
    }catch(error){await finish('failed');throw error}
  }
}

const fail=(statusCode,code,message)=>Object.assign(new Error(message),{statusCode,code:`SHADOW_AI_SAFETY_${code}`})
const modes=new Set(['off','monitor'])
function inputFor(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==4||!['admin_mode','reader_mode','expected_updated_at','pin'].every(key=>Object.hasOwn(body,key))||!modes.has(body.admin_mode)||!modes.has(body.reader_mode)||typeof body.expected_updated_at!=='string'||!Number.isFinite(Date.parse(body.expected_updated_at))||typeof body.pin!=='string'||!/^\d{6}$/.test(body.pin))throw fail(400,'INVALID','Valid monitoring settings and a six-digit Passkey PIN are required.')
  return {admin_mode:body.admin_mode,reader_mode:body.reader_mode,expected_updated_at:body.expected_updated_at}
}
export function createShadowAiSafetyOwnerSettings({monitor,verifyPin}={}){
  if(typeof monitor?.update!=='function'||typeof verifyPin!=='function')throw new TypeError('Owner settings dependencies required')
  const pending=new Set()
  return async function update(req){
    const admin=req?.admin
    if(admin?.role!=='owner'||typeof admin.admin_id!=='string'||!admin.admin_id.trim())throw fail(403,'OWNER_REQUIRED','Owner permission required.')
    const settings=inputFor(req.body)
    const id=admin.admin_id
    if(pending.has(id))throw fail(429,'BUSY','A settings verification is already running.')
    pending.add(id)
    try{
      const verified=await verifyPin({admin,req,pin:req.body.pin,purpose:'shadow_ai_monitor_settings_update'})
      if(verified?.ok!==true){
        if(verified?.status===423)throw fail(423,'PIN_LOCKED','Passkey PIN is temporarily locked.')
        throw fail(403,'PIN_REQUIRED','Passkey PIN verification failed.')
      }
      return {settings:await monitor.update(admin,settings),enforcement_available:false}
    }finally{pending.delete(id)}
  }
}

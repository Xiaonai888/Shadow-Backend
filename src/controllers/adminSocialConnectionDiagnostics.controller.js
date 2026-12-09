import {SocialDiagnosticsReadError} from '../services/socialMedia/socialConnectionDiagnosticsRead.service.js'

// Also enforce the route's guards here: this handler is never a public reader.
export function createAdminSocialConnectionDiagnosticsHandlers({service,env=process.env,onError=()=>{}}={}){
  if(typeof service?.list!=='function'||typeof service?.detail!=='function'||typeof onError!=='function')throw new TypeError('SOCIAL_DIAGNOSTICS_HANDLER_DEPENDENCIES')
  const handle=fn=>async(req,res)=>{
    res.set('Cache-Control','private, no-store, max-age=0')
    res.set('Referrer-Policy','no-referrer')
    try{
      if(req.admin?.has_all_permissions!==true)throw new SocialDiagnosticsReadError('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
      if(env.SOCIAL_PROMOTION_ADMIN_ENABLED!=='true'||env.SOCIAL_CONNECTION_DIAGNOSTICS_ENABLED!=='true')throw new SocialDiagnosticsReadError('SOCIAL_DIAGNOSTICS_DISABLED',503)
      const actor=req.admin.admin_id
      if(typeof actor!=='string'||!actor||actor.length>128||actor.trim()!==actor||/[\x00-\x1f\x7f]/.test(actor))throw new SocialDiagnosticsReadError('SOCIAL_DIAGNOSTICS_IDENTITY_INVALID',401)
      return res.json({ok:true,...await fn(req,actor)})
    }catch(error){
      const known=error instanceof SocialDiagnosticsReadError
      const code=known?error.code:'SOCIAL_DIAGNOSTICS_READ_UNAVAILABLE',status=known?error.status:503
      if(status>=500&&code!=='SOCIAL_DIAGNOSTICS_DISABLED')try{onError('SOCIAL_DIAGNOSTICS_READ_UNAVAILABLE')}catch{}
      return res.status(status).json({ok:false,code,message:code})
    }
  }
  return Object.freeze({
    list:handle((req,actor)=>service.list(actor,req.query)),
    detail:handle((req,actor)=>service.detail(actor,req.params.id))
  })
}

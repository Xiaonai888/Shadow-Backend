import {SocialOAuthError} from './socialOAuthState.service.js'
import {wrapSocialOAuthAdminOperation} from './socialOAuthAdminFlow.service.js'
import {socialOAuthLinkStartFailure} from './socialOAuthLinkFlow.service.js'
import {renderSocialOAuthLinkResult} from './socialOAuthLinkReturn.service.js'

const providers=new Set(['facebook','threads'])
const fail=(code,status=400)=>{throw new SocialOAuthError(code,status)}
export function socialOAuthLinkEnabled(env=process.env){
  return env.SOCIAL_PROMOTION_ADMIN_ENABLED==='true'&&env.SOCIAL_OAUTH_ADMIN_ENABLED==='true'&&env.SOCIAL_OAUTH_LINK_ENABLED==='true'
}
export function linkResponseHeaders(req,res,next){
  res.set('Cache-Control','private, no-store, max-age=0')
  res.set('Referrer-Policy','no-referrer')
  res.set('X-Content-Type-Options','nosniff')
  res.set('X-Frame-Options','DENY')
  res.set('X-Robots-Tag','noindex, nofollow')
  res.set('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  next()
}
export function parseLinkCallback(query){
  if(!query||typeof query!=='object'||Array.isArray(query)||typeof query.state!=='string'||!(/^[A-Za-z0-9_-]{43}$/).test(query.state))fail('SOCIAL_LINK_STATE_INVALID')
  const denied=Object.hasOwn(query,'error')||Object.hasOwn(query,'error_code')
  if(denied){
    if(Object.hasOwn(query,'code')||['error','error_code'].some(k=>Object.hasOwn(query,k)&&(typeof query[k]!=='string'||!query[k]||query[k].length>256)))fail('SOCIAL_OAUTH_CODE_INVALID')
    return {state:query.state,denied:true}
  }
  if(typeof query.code!=='string'||!query.code||query.code.length>8192||/\s/.test(query.code))fail('SOCIAL_OAUTH_CODE_INVALID')
  return {state:query.state,code:query.code,denied:false}
}
export function createSocialOAuthLinkHttp({store,flow,lifecycle=null,onError=()=>{},env=process.env}={}){
  if(![store?.status,store?.approve,store?.cancel,flow?.start,flow?.callback,onError].every(x=>typeof x==='function')||lifecycle!==null&&![lifecycle.approve,lifecycle.cancel,lifecycle.reconcile].every(x=>typeof x==='function'))throw new TypeError('SOCIAL_LINK_HTTP_DEPENDENCIES')
  const wrap=fn=>wrapSocialOAuthAdminOperation(fn,{onError})
  const callback=provider=>async(req,res)=>{
    if(req.method!=='GET')return res.status(405).end()
    let result='failed'
    try{
      if(!providers.has(provider))fail('SOCIAL_OAUTH_PROVIDER_INVALID')
      const value=await flow.callback(provider,parseLinkCallback(req.query))
      if(value?.status==='review')result='review'
    }catch(error){
      const code=error instanceof SocialOAuthError&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(error.code||'')?error.code:'SOCIAL_LINK_CALLBACK_FAILED'
      try{onError(code)}catch{}
    }
    return res.redirect(303,`/api/social-oauth/link/result?result=${result}`)
  }
  return {
    // Preserve the existing status/code contract; add only safe server-generated correlation data.
    async start(req,res){
      try{return res.json({ok:true,...await flow.start(req,req.body?.provider)})}
      catch(error){
        const known=error instanceof SocialOAuthError&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(error.code||'')&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599
        const code=known?error.code:'SOCIAL_OAUTH_REQUEST_FAILED',status=known?error.status:500
        if(status>=500)try{onError(code)}catch{}
        return res.status(status).json({ok:false,code,message:code,...(known?socialOAuthLinkStartFailure(error):{})})
      }
    },
    status:wrap(async req=>{
      const status=await store.status(req,req.params.id)
      let diagnosticId=null
      try{diagnosticId=await flow.diagnosticForVerifiedLink?.(status)}catch{}
      return {...status,...(diagnosticId?{diagnosticId}:{})}
    }),
    approve:wrap(req=>(lifecycle??store).approve(req,req.params.id,req.body?.keys)),
    cancel:wrap(req=>(lifecycle??store).cancel(req,req.params.id)),
    reconcile:wrap(req=>lifecycle?lifecycle.reconcile(req,req.params.id):({reconciled:false})),
    facebook:callback('facebook'),
    threads:callback('threads'),
    result(req,res){return renderSocialOAuthLinkResult(res,{review:req.query?.result==='review',env})}
  }
}

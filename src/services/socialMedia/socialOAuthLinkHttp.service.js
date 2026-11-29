import {SocialOAuthError} from './socialOAuthState.service.js'
import {wrapSocialOAuthAdminOperation} from './socialOAuthAdminFlow.service.js'

const providers=new Set(['facebook','threads'])
const results={review:'Authorization received. Return to Shadow Admin and review the accounts before saving.',failed:'Authorization did not complete. Return to Shadow Admin and try again.'}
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
export function createSocialOAuthLinkHttp({store,flow,onError=()=>{}}={}){
  if(![store?.status,store?.approve,store?.cancel,flow?.start,flow?.callback,onError].every(x=>typeof x==='function'))throw new TypeError('SOCIAL_LINK_HTTP_DEPENDENCIES')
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
    start:wrap(req=>flow.start(req,req.body?.provider)),
    status:wrap(req=>store.status(req,req.params.id)),
    approve:wrap(req=>store.approve(req,req.params.id,req.body?.keys)),
    cancel:wrap(req=>store.cancel(req,req.params.id)),
    facebook:callback('facebook'),
    threads:callback('threads'),
    result(req,res){
      const ok=req.query?.result==='review'
      const message=results[ok?'review':'failed']
      return res.status(200).type('text/html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shadow Social Connection</title><main><h1>Shadow Social Connection</h1><p>${message}</p><p>You may close this tab.</p></main></html>`)
    }
  }
}

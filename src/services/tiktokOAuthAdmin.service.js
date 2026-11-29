import {SocialOAuthError} from './socialOAuthState.service.js'

export function createTikTokOAuthAdmin({stateStore,oauth,accountStore,verifyContext}={}){
  if(![stateStore?.issue,stateStore?.consume,oauth?.authorizationUrl,oauth?.complete,accountStore?.save,accountStore?.list,verifyContext].every(v=>typeof v==='function'))throw TypeError('SOCIAL_TIKTOK_ADMIN_DEPENDENCIES')
  function context(req){
    if(req?.admin?.has_all_permissions!==true)throw new SocialOAuthError('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
    const {connectionId,context:binding}=verifyContext(req,'tiktok')
    if(connectionId!==null||binding?.provider!=='tiktok')throw new SocialOAuthError('SOCIAL_TIKTOK_CONNECTION_INVALID')
    return binding
  }
  return Object.freeze({
    async start(req){const binding=context(req);return {authorizationUrl:oauth.authorizationUrl(await stateStore.issue(binding))}},
    async complete(req){
      const binding=context(req),{code,state}=req.body
      if(typeof code!=='string'||!code||code.length>8192||/\s/.test(code))throw new SocialOAuthError('SOCIAL_OAUTH_CODE_INVALID')
      await stateStore.consume(binding,state)
      const item=await accountStore.save(await oauth.complete(code))
      return {item,saved:1,skipped:0,publishing_enabled:false}
    },
    async list(req){if(req?.admin?.has_all_permissions!==true)throw new SocialOAuthError('SOCIAL_ADMIN_PERMISSION_REQUIRED',403);return accountStore.list(req.query?.page)}
  })
}

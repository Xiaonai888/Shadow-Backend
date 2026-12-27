import {SocialOAuthError} from './socialOAuthState.service.js'

const publishTasks=new Set(['CREATE_CONTENT','MANAGE','PROFILE_PLUS_CREATE_CONTENT','PROFILE_PLUS_FULL_CONTROL','PROFILE_PLUS_MANAGE'])
function assertContext(context){
  if(context?.provider!=='facebook'||typeof context.actorId!=='string'||!context.actorId||context.actorId.length>128||typeof context.sessionBinding!=='string'||!context.sessionBinding||context.sessionBinding.length>16384)throw new SocialOAuthError('SOCIAL_OAUTH_IDENTITY_INVALID')
}
function validToken(x){return typeof x?.token==='string'&&x.token.length>0&&x.token.length<=16384&&!/\s/.test(x.token)&&Number.isSafeInteger(x.expiresIn)&&x.expiresIn>0&&x.expiresIn<=31536000}
export function createSocialOAuthAdmin({stateStore,facebook,grantedPermissions,accountStore,profileLookup=null,clock=Date.now,observeStage=null,observeProcessing=false}={}){
  if(![stateStore?.issue,stateStore?.consume,facebook?.authorizationUrl,facebook?.exchangeCode,facebook?.extendUserToken,facebook?.accountPage,grantedPermissions,accountStore?.importAdmin,clock].every(fn=>typeof fn==='function')||profileLookup!==null&&typeof profileLookup!=='function')throw new TypeError('SOCIAL_OAUTH_ADMIN_DEPENDENCIES')
  function emit(stage,status,started,error){try{observeStage?.({stage,status,source:'provider',durationMs:Math.max(0,Math.round(performance.now()-started)),error})}catch{}}
  async function run(stage,work){
    const started=performance.now()
    if(observeProcessing)emit(stage,'processing',started)
    try{const value=await work();emit(stage,'success',started);return value}catch(error){emit(stage,'failed',started,error);throw error}
  }
  return {
    async start(context){
      assertContext(context)
      const state=await stateStore.issue(context)
      return {authorizationUrl:facebook.authorizationUrl(state)}
    },
    async complete(context,{state,code}={}){
      assertContext(context)
      if(typeof code!=='string'||!code||code.length>8192||/\s/.test(code))throw new SocialOAuthError('SOCIAL_OAUTH_CODE_INVALID')
      await stateStore.consume(context,state)
      const initial=await run('exchange_token',async()=>{
  const value=await facebook.exchangeCode(code)

  const verifiedZeroExpiry=
    value?.expiryStatus==='verified_zero' &&
    value.expiresIn===null &&
    typeof value.token==='string' &&
    value.token.length>0 &&
    value.token.length<=16384 &&
    !/\s/.test(value.token)

  if(!validToken(value) && !verifiedZeroExpiry){
    throw new SocialOAuthError(
      'SOCIAL_OAUTH_TOKEN_RESPONSE_INVALID',
      502
    )
  }

  return value
})
      const extended = await run('extend_token', async () => {
  const value = await facebook.extendUserToken(initial.token)

  const verifiedZeroExpiry =
    value?.expiryStatus === 'verified_zero' &&
    value.expiresIn === null &&
    typeof value.token === 'string' &&
    value.token.length > 0 &&
    value.token.length <= 16384 &&
    !/\s/.test(value.token)

  if (!validToken(value) && !verifiedZeroExpiry) {
    throw new SocialOAuthError(
      'SOCIAL_OAUTH_TOKEN_RESPONSE_INVALID',
      502
    )
  }

  return value
})
      const now=clock()
      if(!Number.isFinite(now))throw new SocialOAuthError('SOCIAL_OAUTH_CLOCK_INVALID',503)
      const expiresAt =
  extended.expiryStatus === 'verified_zero'
    ? null
    : new Date(
        now + extended.expiresIn * 1000
      ).toISOString()
      const grants=await run('verify_permissions',async()=>{
        const value=await grantedPermissions(extended.token)
        if(typeof value?.facebook!=='boolean'||typeof value?.instagram!=='boolean')throw new SocialOAuthError('SOCIAL_OAUTH_GRANTS_INVALID',502)
        if(!value.facebook&&!value.instagram)throw new SocialOAuthError('SOCIAL_OAUTH_PUBLISH_PERMISSIONS_REQUIRED',403)
        return value
      })
      const accounts=new Map(),pages=new Set(),cursors=new Set()
      let after=null,skippedPages=0,facebookCount=0,instagramCount=0
      function add(account){
        const key=`${account.platform}:${account.externalId}`
        if(accounts.has(key))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_DUPLICATE',502)
        accounts.set(key,account)
      }
      await run('fetch_pages',async()=>{
        for(let i=0;i<4;i++){
          const result=await facebook.accountPage(extended.token,after)
          if(!Array.isArray(result?.pages)||result.pages.length>25||result.after!==null&&(typeof result.after!=='string'||!result.after||cursors.has(result.after)))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_RESPONSE_INVALID',502)
          for(const page of result.pages){
            if(pages.has(page.pageId))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_DUPLICATE',502)
            pages.add(page.pageId)
            if(!Array.isArray(page.tasks)||!page.tasks.some(task=>publishTasks.has(task))){skippedPages++;continue}
            if(grants.facebook){add({platform:'facebook',externalId:page.pageId,displayName:page.displayName,token:page.pageToken,expiresAt:null});facebookCount++}
            if(
  grants.instagram &&
  page.instagram &&
  expiresAt !== null
){
            add({platform:'instagram',externalId:page.instagram.id,displayName:page.instagram.username,token:extended.token,expiresAt});instagramCount++}
          }
          after=result.after
          if(after===null)break
          cursors.add(after)
        }
        if(after!==null)throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_LIMIT',422)
      })
      const rows=[...accounts.values()]
      const profile=profileLookup&&grants.facebook?await run('fetch_accounts',()=>profileLookup(extended.token)):null
      const imported=profile?await accountStore.importAdmin(rows,profile):await accountStore.importAdmin(rows)
      const {saved,skipped}=imported
      return {pagesFound:pages.size,facebookFound:facebookCount,instagramFound:instagramCount,skippedPages,saved,skipped,...(profile?{profileId:imported.profileId,pageCount:imported.pageCount}:{})}
    }
  }
}

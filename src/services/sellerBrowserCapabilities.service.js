// Public capability hints only. Profile creation is separate from sales release.
// Authentication, owner checks, catalog policy, tracking and accounting remain
// enforced by the existing Backend routes and database functions.
// Preserve the old OFF response shape for older clients and mounted-route tests.
const OFF = Object.freeze({ready:false,trackingReady:false,avatarReady:false,walletReady:false})
export function createSellerBrowserCapabilities({db,env=process.env,now=Date.now,profileMounted=true,fullRuntimeMounted=true}={}) {
  let cached=OFF,expires=0,cachedKey='',inflight=null
  function config() {
    const production=env.SHADOW_DEPLOYMENT_ENV==='production' &&
      env.SHADOW_SELLER_PDF_SHARED_ABA_STAGING!=='true' && env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE!=='true'
    const profile=production && profileMounted===true &&
      env.SHADOW_SELLER_API_READY==='true' && env.SHADOW_SELLER_CATALOG_READY==='true'
    const keys=['SHADOW_SELLER_STORY_READY','SHADOW_SELLER_PUBLIC_READY','SHADOW_SELLER_TRACKING_READY',
      'SHADOW_SELLER_QUALIFIED_READ_READY','SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY',
      'SHADOW_SELLER_EPISODE_ACCOUNTING_READY','SHADOW_SELLER_PDF_ACCOUNTING_READY']
    const full=profile && fullRuntimeMounted===true && keys.every(k=>env[k]==='true')
    const avatar=full && env.SHADOW_SELLER_AVATAR_READY==='true'
    const wallet=full && env.SHADOW_REFERRAL_READ_API_READY==='true' &&
      env.SHADOW_REFERRAL_WRITE_API_READY==='true' && env.SHADOW_REFERRAL_WITHDRAWAL_READY==='true'
    return {profile,full,avatar,wallet}
  }
  return async function read() {
    const flags=config(),key=JSON.stringify(flags)
    if(!flags.profile) return OFF
    if(cachedKey===key && now()<expires) return cached
    if(inflight) {
      if(inflight.key===key) return inflight.promise
      // Never serve stale ready flags while configuration is changing.
      return OFF
    }
    const entry={key,promise:null}
    entry.promise=(async()=>{
      let value=OFF
      try {
        const {data,error}=await db.from('shadow_seller_policy_v1')
          .select('enabled,profile_enabled,author_eligibility_mode,seller_discount_eligibility_mode')
          .eq('id',1).maybeSingle()
        if(JSON.stringify(config())!==key)return OFF
        if(!error && (data?.enabled===true || data?.profile_enabled===true)) {
          const ready=flags.full && data.enabled===true && data.author_eligibility_mode==='automatic' &&
            data.seller_discount_eligibility_mode==='same_as_referral'
          value=Object.freeze({ready,profileReady:true,trackingReady:ready,
            avatarReady:ready&&flags.avatar,walletReady:ready&&flags.wallet})
        }
      } catch { /* No internal configuration or DB errors exposed. */ }
      cached=value;cachedKey=key;expires=now()+(value.profileReady?15000:5000)
      return value
    })()
    inflight=entry
    try { return await entry.promise } finally { if(inflight===entry)inflight=null }
  }
}

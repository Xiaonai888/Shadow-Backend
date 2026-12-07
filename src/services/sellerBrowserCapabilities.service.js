// Public UI capability hints only. All authorization, attribution and accounting
// remain in existing backend routes and database functions. No secrets, IDs,
// environment contents, policy details or payment credentials are returned.
const OFF = Object.freeze({ready:false,trackingReady:false,avatarReady:false,walletReady:false})
export function createSellerBrowserCapabilities({db,env=process.env,now=Date.now}={}) {
  let cached=OFF,expires=0,inflight=null
  function configured() {
    const keys=['SHADOW_SELLER_API_READY','SHADOW_SELLER_CATALOG_READY','SHADOW_SELLER_STORY_READY',
      'SHADOW_SELLER_PUBLIC_READY','SHADOW_SELLER_TRACKING_READY','SHADOW_SELLER_QUALIFIED_READ_READY',
      'SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY','SHADOW_SELLER_EPISODE_ACCOUNTING_READY',
      'SHADOW_SELLER_PDF_ACCOUNTING_READY']
    return env.SHADOW_DEPLOYMENT_ENV==='production' && keys.every(k=>env[k]==='true') &&
      env.SHADOW_SELLER_PDF_SHARED_ABA_STAGING!=='true' && env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE!=='true'
  }
  return async function read() {
    if(!configured()) return OFF
    if(now()<expires) return cached
    if(inflight) return inflight
    inflight=(async()=>{
      let value=OFF
      try {
        const {data,error}=await db.from('shadow_seller_policy_v1')
          .select('enabled,author_eligibility_mode,seller_discount_eligibility_mode')
          .eq('id',1).maybeSingle()
        if(!error && data?.enabled===true && data.author_eligibility_mode==='automatic' &&
          data.seller_discount_eligibility_mode==='same_as_referral' && configured()) {
          value=Object.freeze({ready:true,trackingReady:true,
            avatarReady:env.SHADOW_SELLER_AVATAR_READY==='true',
            walletReady:env.SHADOW_REFERRAL_READ_API_READY==='true' &&
              env.SHADOW_REFERRAL_WRITE_API_READY==='true' && env.SHADOW_REFERRAL_WITHDRAWAL_READY==='true'})
        }
      } catch { /* UI fails closed; no error details sent to the browser. */ }
      cached=value;expires=now()+(value.ready?15000:5000)
      return value
    })()
    try { return await inflight } finally { inflight=null }
  }
}

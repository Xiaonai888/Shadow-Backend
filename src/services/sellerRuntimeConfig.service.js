import {createSellerGuestTokenCodec} from './sellerGuestToken.service.js'

// Shared release options for server.js and the qualified-view controller.
// Defaults OFF. No database, network, or storage writes at startup.
// Turning a flag on is NOT proof that the environment is isolated, the SQL
// policy is approved, or the relevant regression checks passed.
export function resolveSellerRuntimeFlags(env=process.env){
 const ready=env.SHADOW_SELLER_API_READY==='true'
 const catalogReady=ready&&env.SHADOW_SELLER_CATALOG_READY==='true'
 const storyReady=catalogReady&&env.SHADOW_SELLER_STORY_READY==='true'
 const publicReady=ready&&env.SHADOW_SELLER_PUBLIC_READY==='true'
 const trackingReady=publicReady&&storyReady&&env.SHADOW_SELLER_TRACKING_READY==='true'
 const adminReady=ready&&env.SHADOW_SELLER_ADMIN_READ_READY==='true'
 const qualifiedReadReady=trackingReady&&env.SHADOW_SELLER_QUALIFIED_READ_READY==='true'
 return Object.freeze({ready,catalogReady,storyReady,publicReady,trackingReady,adminReady,qualifiedReadReady})
}

// Dedicated random 32-byte base64url key; never use JWT_SECRET, Supabase keys,
// or a new random key on each restart. Never log the key or include it in JSON.
// Invalid configuration disables attribution only, not existing site startup.
export function createSellerRuntimeOptions({env=process.env,onError=()=>{}}={}){
 const flags=resolveSellerRuntimeFlags(env)
 const {qualifiedReadReady,...mount}=flags
 if(!flags.trackingReady)return Object.freeze({...mount,qualifiedReadReady:false})
 const encoded=env.SHADOW_SELLER_GUEST_SECRET
 const key=typeof encoded==='string'&&/^[A-Za-z0-9_-]{43}$/.test(encoded)?Buffer.from(encoded,'base64url'):null
 if(!key||key.length!==32||key.toString('base64url')!==encoded||new Set(key).size<2){
  try{onError('SELLER_GUEST_SECRET_INVALID')}catch{}
  return Object.freeze({...mount,trackingReady:false,qualifiedReadReady:false})
 }
 const codec=createSellerGuestTokenCodec({secret:key})
 return Object.freeze({...mount,qualifiedReadReady,codec})
}

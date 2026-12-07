import {SellerError,sellerUuid} from './sellerPolicy.service.js'
import {sellerPdfProductionReady} from './sellerPdfCheckoutSnapshot.service.js'
// Both gates default OFF. Accounting readiness is a release prerequisite,
// not established by deploying this storefront adapter.
export function sellerPdfStorefrontReady(env=process.env){
 const encoded=env.SHADOW_SELLER_GUEST_SECRET
 const key=typeof encoded==='string'&&/^[A-Za-z0-9_-]{43}$/.test(encoded)?Buffer.from(encoded,'base64url'):null
 if(!key||key.length!==32||key.toString('base64url')!==encoded||new Set(key).size<2)return false
 return env.SHADOW_SELLER_API_READY==='true' && env.SHADOW_SELLER_PUBLIC_READY==='true' &&
 env.SHADOW_SELLER_CATALOG_READY==='true' && env.SHADOW_SELLER_STORY_READY==='true' &&
 env.SHADOW_SELLER_TRACKING_READY==='true' && sellerPdfProductionReady(env) &&
 env.SHADOW_SELLER_PDF_STOREFRONT_READY==='true'
}
export function normalizeSellerPdfOffer(value,ready=false){
 if(value===null)return null
 const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
 if(ready!==true||!value||typeof value!=='object'||Array.isArray(value))throw invalid()
 const {productId,priceUsd,authorPageUsername}=value
 if(typeof priceUsd!=='string'||! /^(?:0|[1-9]\d{0,9})\.\d{2}$/.test(priceUsd)||priceUsd==='0.00')throw invalid()
 if(typeof authorPageUsername!=='string'||! /^[a-z0-9_][a-z0-9_.-]{0,79}$/.test(authorPageUsername))throw invalid()
 return {productId:sellerUuid(productId),priceUsd,authorPageUsername}
}

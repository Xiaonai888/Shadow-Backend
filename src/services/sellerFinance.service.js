import {SellerError,requireSellerReady,sellerActor,sellerPage,sellerUuid} from './sellerPolicy.service.js'
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const fields=['balance_diamonds','reserved_diamonds','available_diamonds','seller_net_diamonds','referral_net_diamonds','episode_net_diamonds','pdf_net_usd']
// Numeric results must be exact decimal strings (configure DB driver accordingly).
function decimal(x){if(typeof x!=='string'||! /^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,8})?$/.test(x))throw invalid();return x}
function list(x,max){if(!Array.isArray(x)||x.length>max||x.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw invalid();return x}
function overview(x){const a=Array.isArray(x)?list(x,1)[0]:x;if(!a)throw invalid();return Object.fromEntries(fields.map(k=>[k,decimal(a[k])]))}
function history(r){if(!['episode','pdf'].includes(r.sale_kind)||r.currency!==(r.sale_kind==='episode'?'DIAMOND':'USD')||typeof r.purchased_at!=='string'||!Number.isFinite(Date.parse(r.purchased_at)))throw invalid();return {commissionId:sellerUuid(r.commission_id),storyId:sellerUuid(r.story_id),saleKind:r.sale_kind,currency:r.currency,paidAmount:decimal(r.paid_amount),commissionAmount:decimal(r.commission_amount),creditedDiamonds:decimal(r.credited_diamonds),reversedNative:decimal(r.reversed_native),reversedDiamonds:decimal(r.reversed_diamonds),purchasedAt:r.purchased_at}}
// Read-only, uncached. Shared wallet and withdrawal remain with Referral; no new
// balance, no payment request creation. The adapter checks the caller's entitlement
// to view Seller Finance (including suspended sellers' historical earnings).
export function createSellerFinanceService({ready=false,authenticate,execute,authorizeFinance}={}){
  async function actor(context){requireSellerReady(ready);const u=await sellerActor(authenticate,context);if(typeof execute!=='function'||typeof authorizeFinance!=='function')throw new SellerError('SELLER_NOT_READY',503);if(await authorizeFinance(context,u)!==true)throw new SellerError('SELLER_FORBIDDEN',403);return u}
  return Object.freeze({
    async overview(context){const u=await actor(context);return overview(await execute('shadow_seller_finance_overview_v1',{p_user:u}))},
    async history(context,page=1){const u=await actor(context),p=sellerPage(page);const rows=list(await execute('shadow_seller_finance_history_v1',{p_user:u,p_page:p}),10);return {items:rows.map(history),page:p,pageSize:10,mayHaveNext:rows.length===10}},
  })
}

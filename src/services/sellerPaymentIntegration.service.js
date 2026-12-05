import {SellerError,requireSellerReady,sellerUuid} from './sellerPolicy.service.js'
const invalid=()=>new SellerError('SELLER_PAYMENT_SOURCE_INVALID',503)
const notReady=()=>new SellerError('SELLER_NOT_READY',503)
function adapter(f){if(typeof f!=='function')throw notReady();return f}
function kind(x){if(!['episode','pdf'].includes(x))throw invalid();return x}
function key(x){if(typeof x!=='string'||x.length<1||x.length>250||x!==x.trim()||/[\u0000-\u001f]/u.test(x))throw invalid();return x}
function decimal(x,scale=8){if(typeof x!=='string'||!new RegExp(`^(?:0|[1-9]\\d{0,19})(?:\\.\\d{1,${scale}})?$`).test(x))throw invalid();return x}
function units(x,scale=8){const [a,b='']=decimal(x,scale).split('.');return BigInt(a)*10n**BigInt(scale)+BigInt(b.padEnd(scale,'0'))}
function one(x){if(Array.isArray(x))x=x.length===1?x[0]:null;if(!x||typeof x!=='object')throw invalid();return x}
function timestamp(x){if(typeof x!=='string'||!Number.isFinite(Date.parse(x))||!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(x))throw invalid();return x}
// INTERNAL ONLY: no route. The canonical purchase/refund transaction owns t.
// Adapters must lock and dedupe the real source, verify committed-to-be payment,
// provenance, exact original author allocation, and apply adjustment to the same
// transaction. Existing canonical replay must never enter the new allocation path.
// Do not wrap a Supabase HTTP call or a separately committed sale as t.
// For disabled integration keep the existing payment path unchanged; do not call.
export function createSellerPaymentIntegration({ready=false,loadVerifiedPurchase,loadVerifiedRefund,loadRate,applyAuthorDeduction,applyAuthorRefundAdjustment}={}){
  async function settle(t,source){
    requireSellerReady(ready);adapter(t?.execute);const k=kind(source?.kind),s=key(source?.sourceKey)
    const p=await adapter(loadVerifiedPurchase)(t,{kind:k,sourceKey:s})
    if(p?.verified!==true||p.kind!==k||p.sourceKey!==s||typeof p.newPurchase!=='boolean')throw invalid()
    if(!p.newPurchase)return {replay:true} // canonical handler returns prior result
    const buyer=sellerUuid(p.buyerUserId),story=sellerUuid(p.storyId),author=sellerUuid(p.authorUserId)
    const original=decimal(p.originalAmount,4),paid=decimal(p.paidAmount,4),authorAmount=decimal(p.authorAmount)
    if(units(original)===0n||units(paid)>units(original)||units(authorAmount)>units(paid)||typeof p.referralEligible!=='boolean'||typeof p.sellerEligible!=='boolean')throw invalid()
    let rate=null,rateSource=null
    // Require authoritative rate only for potentially eligible PDF. No hardcoded rate.
    if(k==='pdf'&&p.sellerEligible&&units(paid)>0n){const r=await adapter(loadRate)(t,p);if(r?.verified!==true||typeof r.source!=='string'||r.source.trim().length<1||r.source.length>160)throw invalid();rate=decimal(r.usdPerDiamond,12);if(units(rate,12)===0n)throw invalid();rateSource=r.source}
    const q=one(await t.execute('shadow_seller_settle_commission_v1',{p_kind:k,p_source_key:s,p_buyer:buyer,p_story:story,p_author:author,p_original:original,p_paid:paid,p_author_amount:authorAmount,p_purchased_at:timestamp(p.purchasedAt),p_referral_eligible:k==='episode'&&p.referralEligible,p_seller_eligible:p.sellerEligible,p_usd_per_diamond:rate,p_rate_source:rateSource}))
    if(!['none','referral','seller'].includes(q.allocation)||typeof q.new_allocation!=='boolean')throw invalid()
    const amount=decimal(q.native_commission),wallet=decimal(q.wallet_diamonds)
    if(q.allocation==='none'){if(q.new_allocation||units(amount)!==0n||units(wallet)!==0n||q.recipient_user_id!==null)throw invalid();return {allocation:'none',nativeCommission:amount}}
    // A fresh canonical sale and a replayed ledger entry indicate inconsistency.
    if(!q.new_allocation||units(amount)===0n||units(amount)>units(authorAmount)||units(amount)*10n!==units(paid)||units(wallet)===0n||(k==='pdf'&&q.allocation==='referral'))throw invalid()
    const recipient=sellerUuid(q.recipient_user_id);if(recipient===buyer)throw invalid()
    if(await adapter(applyAuthorDeduction)(t,{purchase:p,allocation:q.allocation,nativeCommission:amount,recipientUserId:recipient})!==true)throw invalid()
    return {allocation:q.allocation,nativeCommission:amount,walletDiamonds:wallet}
  }
  async function reverse(t,source){
    requireSellerReady(ready);adapter(t?.execute);const k=kind(source?.kind),s=key(source?.sourceKey),rkey=key(source?.refundKey)
    const p=await adapter(loadVerifiedRefund)(t,{kind:k,sourceKey:s,refundKey:rkey})
    if(p?.verified!==true||p.kind!==k||p.sourceKey!==s||p.refundKey!==rkey||typeof p.newRefund!=='boolean'||!['none','referral','seller'].includes(p.allocation))throw invalid()
    if(!p.newRefund)return {replay:true}
    const refunded=decimal(p.refundedPaid,k==='pdf'?2:4);if(units(refunded)===0n)throw invalid()
    if(p.allocation==='none')return {allocation:'none',nativeReversal:'0'}
    if(p.allocation==='referral'&&k!=='episode')throw invalid()
    let amount
    if(p.allocation==='referral'){
      // Existing referral reversal returns amount, not replay flag. Verified
      // refund loader MUST prove this refund key has not already been applied.
      amount=decimal(await t.execute('shadow_referral_reverse_commission_v1',{p_unlock_key:s,p_refund_key:rkey,p_refunded_paid_diamonds:refunded}))
    }else{
      const q=one(await t.execute('shadow_seller_reverse_settlement_v1',{p_kind:k,p_source_key:s,p_refund_key:rkey,p_refunded_paid:refunded}))
      if(q.new_reversal!==true)throw invalid();amount=decimal(q.native_reversal)
    }
    if(units(amount)===0n||units(amount)*10n!==units(refunded))throw invalid()
    if(await adapter(applyAuthorRefundAdjustment)(t,{refund:p,nativeReversal:amount})!==true)throw invalid()
    return {allocation:p.allocation,nativeReversal:amount}
  }
  return Object.freeze({settle,reverse})
}

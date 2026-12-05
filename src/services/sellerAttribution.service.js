import { SellerError, requireSellerReady, sellerActor, sellerSlug, sellerUuid } from './sellerPolicy.service.js'

const notReady = () => new SellerError('SELLER_NOT_READY', 503)
function requireAdapter(fn) { if (typeof fn !== 'function') throw notReady(); return fn }
const noTouch = () => ({ tracked: false })
function touchView(row, buyer, story) {
  // PostgreSQL composite NULL may be normalized to a row of NULL values.
  if (row == null || row.id === null) return noTouch()
  if (Array.isArray(row) && row.length === 1) return touchView(row[0], buyer, story)
  if (!row || row.buyer_user_id !== buyer || row.story_id !== story || !['clicked','interested','active'].includes(row.state)) throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
  return { tracked: true, state: row.state }
}
// Unmounted, server-only service. All identity, session, eligibility and reading
// proof adapters must be trusted. Never use request body as proof of eligibility.
// Guest storage must be bounded, first-touch per session/story, expiry enforced,
// and consumed only once in the SAME transaction as claim. No local Map/cookie
// containing buyer identity. Guest claim adapter must preserve original click
// timestamp and enforce SQL policy, pair locks and capacity; SQL 09 alone starts
// its clock at claim time and MUST NOT be used as a guest backdating shortcut.
export function createSellerAttributionService({ready=false, resolveViewer, authenticate, withTransaction, resolveClick, rememberGuestTouch, claimGuestTouch, verifyRead}={}) {
  const tx = fn => requireAdapter(withTransaction)(async t=>{requireAdapter(t?.execute);return fn(t)})
  async function click(context,{slug,storyId}={}) {
    requireSellerReady(ready)
    const storeSlug=sellerSlug(slug),story=sellerUuid(storyId)
    const viewer=await requireAdapter(resolveViewer)(context)
    if (!viewer || !(viewer.userId===null||typeof viewer.userId==='string')) throw notReady()
    const buyer=viewer.userId===null?null:await sellerActor(authenticate,context)
    if(buyer!==null && buyer!==sellerUuid(viewer.userId)) throw new SellerError('SELLER_UNAUTHORIZED',401)
    return tx(async t=>{
      await t.execute('shadow_seller_require_enabled_v1',{})
      if(buyer!==null) await t.execute('shadow_seller_lock_buyer_v1',{p_buyer:buyer})
      const proof=await requireAdapter(resolveClick)(t,{context,storeSlug,storyId:story,buyerUserId:buyer})
      if(proof?.eligible!==true) return noTouch()
      const store=sellerUuid(proof.storeId)
      if(buyer===null) {
        const saved=await requireAdapter(rememberGuestTouch)(t,{context,storeId:store,storyId:story})
        // Response intentionally does not reveal guest/session identifiers.
        return {tracked:saved===true}
      }
      if(!['new_story','reactivation'].includes(proof.cycle)) return noTouch()
      return touchView(await t.execute('shadow_seller_record_click_v1',{p_buyer:buyer,p_store:store,p_story:story,p_cycle:proof.cycle,p_eligible:true}),buyer,story)
    })
  }
  async function claim(context,{storyId}={}) {
    requireSellerReady(ready); const buyer=await sellerActor(authenticate,context),story=sellerUuid(storyId)
    return tx(async t=>{
      await t.execute('shadow_seller_require_enabled_v1',{})
      await t.execute('shadow_seller_lock_buyer_v1',{p_buyer:buyer})
      // Must resolve the verified pre-login guest session from context, not input.
      return touchView(await requireAdapter(claimGuestTouch)(t,{context,buyerUserId:buyer,storyId:story}),buyer,story)
    })
  }
  async function recordRead(context,{slug,storyId,episodeId}={}) {
    requireSellerReady(ready);const buyer=await sellerActor(authenticate,context),story=sellerUuid(storyId),episode=sellerUuid(episodeId),storeSlug=sellerSlug(slug)
    return tx(async t=>{
      await t.execute('shadow_seller_require_enabled_v1',{})
      await t.execute('shadow_seller_lock_buyer_v1',{p_buyer:buyer})
      // Adapter verifies real recorded reading event for this buyer/episode/story,
      // store listing, current visibility and eligibility. No client 'read=true'.
      const proof=await requireAdapter(verifyRead)(t,{context,buyerUserId:buyer,storyId:story,episodeId:episode,storeSlug})
      if(proof?.verified!==true)return noTouch()
      return touchView(await t.execute('shadow_seller_record_interest_v1',{p_buyer:buyer,p_store:sellerUuid(proof.storeId),p_story:story,p_verified_read:true}),buyer,story)
    })
  }
  return Object.freeze({click,claim,recordRead})
}

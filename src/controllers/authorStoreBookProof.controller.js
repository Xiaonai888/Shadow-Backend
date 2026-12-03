import { supabase } from '../config/supabase.js'
import { deletePrivateBookShippingProof, readPrivateBookShippingProof } from '../services/authorStoreBookProofStorage.service.js'
import { initBookProofDirect, verifyBookProofDirect, promoteBookProofDirect, cleanupBookProofDirect } from '../services/authorStoreBookProofDirect.service.js'

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

async function lookupHold(holdId) {
  const { data: hold, error: holdError } = await supabase.from('author_store_book_payment_holds')
    .select('id,order_id,author_page_id,buyer_id,status,proof_refs').eq('id', holdId).maybeSingle()
  if (holdError) throw holdError
  if (!hold) return null
  const [{ data: author, error: authorError }, { data: order, error: orderError }] = await Promise.all([
    supabase.from('author_pages').select('user_id').eq('id', hold.author_page_id).maybeSingle(),
    supabase.from('author_store_orders').select('id,buyer_id,author_page_id,payment_status,created_at').eq('id', hold.order_id).maybeSingle(),
  ])
  if (authorError || orderError) throw authorError || orderError
  if (!author || !order || order.author_page_id !== hold.author_page_id || order.buyer_id !== hold.buyer_id || order.payment_status !== 'paid') return null
  return { hold, order, authorId: author.user_id }
}

function fail(statusCode,message) { return Object.assign(new Error(message),{statusCode}) }
async function uploadContext(req) {
  const holdId = String(req.params?.holdId || '')
  const userId = String(req.user?.user_id || '')
  if (!UUID.test(holdId) || !UUID.test(userId)) throw fail(400,'Invalid shipping proof request')
  const record = await lookupHold(holdId)
  if (!record) throw fail(404,'Verified book hold not found')
  if (record.authorId !== userId) throw fail(403,'Only this author may upload shipping proof')
  return {holdId,userId,authorPageId:record.hold.author_page_id,record}
}
async function assertOpenBookHold(record) {
  if (!['awaiting_reader','under_review'].includes(record.hold.status)) throw fail(409,'Book hold is already finalized')
  const {data:activation,error:activationError} = await supabase.from('author_store_book_hold_activation').select('activated_at').eq('id',1).maybeSingle()
  if (activationError) throw activationError
  if (!activation || !Number.isFinite(Date.parse(record.order.created_at)) || !Number.isFinite(Date.parse(activation.activated_at)) || Date.parse(record.order.created_at)<Date.parse(activation.activated_at)) throw fail(409,'This is a legacy order')
  const {data:bookItems,error:itemsError} = await supabase.from('author_store_order_items').select('id').eq('order_id',record.order.id).ilike('product_type','book').limit(1)
  if (itemsError) throw itemsError
  if (!bookItems?.length) throw fail(409,'Physical book order required')
}
function uploadFailure(res,error) {
  const status = Number(error?.statusCode)
  if (status>=400 && status<500) return res.status(status).json({ok:false,message:error.message})
  console.error('AUTHOR BOOK DIRECT PROOF ERROR', {code:error?.code || error?.name || 'UNKNOWN'})
  return res.status(status===503?503:500).json({ok:false,message:'Unable to upload private shipping proof'})
}
async function findProof(proofId,ctx) {
  const {data,error} = await supabase.from('author_store_book_shipping_proof_uploads').select('id,storage_key,mime_type,size_bytes').eq('id',proofId).eq('hold_id',ctx.holdId).eq('author_page_id',ctx.authorPageId).eq('uploader_user_id',ctx.userId).maybeSingle()
  if (error) throw error
  return data
}
function sendProof(res,proof,status) { return res.status(status).json({ok:true,proof_id:proof.id,proof_ref:`book-proof:${proof.id}`}) }
export async function initAuthorBookProof(req,res) {
  res.set('Cache-Control','private, no-store')
  try {
    const ctx = await uploadContext(req)
    await assertOpenBookHold(ctx.record)
    return res.status(201).json({ok:true,...initBookProofDirect({...ctx,mimeType:req.body?.mime_type,fileSize:req.body?.file_size})})
  } catch(error) { return uploadFailure(res,error) }
}
const finalizing = new Set()
export async function finalizeAuthorBookProof(req,res) {
  res.set('Cache-Control','private, no-store')
  let lock = ''
  try {
    const ctx = await uploadContext(req)
    const args = {...ctx,uploadToken:req.body?.upload_token}
    const claims = verifyBookProofDirect(args)
    if (finalizing.has(claims.proofId)) throw fail(409,'Shipping proof is already being finalized. Please retry.')
    finalizing.add(claims.proofId)
    lock = claims.proofId
    const existing = await findProof(claims.proofId,ctx)
    if (existing) return sendProof(res,existing,200)
    await assertOpenBookHold(ctx.record)
    const stored = await promoteBookProofDirect(args)
    const {data:proof,error} = await supabase.from('author_store_book_shipping_proof_uploads').insert({
      id:claims.proofId,
      hold_id:ctx.holdId,
      author_page_id:ctx.authorPageId,
      uploader_user_id:ctx.userId,
      storage_key:stored.storageKey,
      mime_type:stored.mimeType,
      size_bytes:stored.sizeBytes,
    }).select('id').single()
    if (error) {
      // Only remove our own copy after a competing committed proof is confirmed,
      // or a definite database validation/constraint failure. Unknown commit
      // outcomes must never delete evidence that may have been committed.
      const committed = await findProof(claims.proofId,ctx)
      if (committed) {
        if (committed.storage_key!==stored.storageKey) await deletePrivateBookShippingProof({...ctx,storageKey:stored.storageKey}).catch(()=>{})
        void cleanupBookProofDirect(args).catch(()=>{})
        return sendProof(res,committed,200)
      }
      if (/^(22|23)/.test(String(error.code || ''))) await deletePrivateBookShippingProof({...ctx,storageKey:stored.storageKey}).catch(()=>{})
      throw error
    }
    if (!proof?.id) throw new Error('Proof insert result is unavailable')
    void cleanupBookProofDirect(args).catch(()=>{})
    return sendProof(res,proof,201)
  } catch(error) { return uploadFailure(res,error) }
  finally { if (lock) finalizing.delete(lock) }
}

export async function viewBookShippingProof(req, res) {
  res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate')
  res.set('X-Content-Type-Options', 'nosniff')
  const holdId = String(req.params?.holdId || '')
  const proofId = String(req.params?.proofId || '')
  const userId = String(req.user?.user_id || '')
  if (![holdId, proofId, userId].every((id) => UUID.test(id))) return res.status(400).json({ ok: false, message: 'Invalid proof identifier' })
  try {
    const record = await lookupHold(holdId)
    if (!record || (record.authorId !== userId && record.hold.buyer_id !== userId)) return res.status(404).json({ ok: false, message: 'Shipping proof unavailable' })
    const { data: proof, error } = await supabase.from('author_store_book_shipping_proof_uploads')
      .select('id,hold_id,author_page_id,storage_key,mime_type,size_bytes,used_at')
      .eq('id', proofId).eq('hold_id', holdId).eq('author_page_id', record.hold.author_page_id).maybeSingle()
    if (error) throw error
    if (!proof || (record.authorId !== userId && !proof.used_at)) return res.status(404).json({ ok: false, message: 'Shipping proof unavailable' })
    const remote = await readPrivateBookShippingProof({ authorPageId: proof.author_page_id, holdId, storageKey: proof.storage_key })
    if (typeof remote?.Body?.pipe !== 'function') throw new Error('Private shipping proof stream unavailable')
    res.set('Content-Type', proof.mime_type)
    res.set('Content-Disposition', 'inline')
    if (Number.isSafeInteger(proof.size_bytes) && proof.size_bytes > 0) res.set('Content-Length', String(proof.size_bytes))
    remote.Body.on('error', (streamError) => res.destroy(streamError))
    res.on('close', () => remote.Body.destroy?.())
    return remote.Body.pipe(res)
  } catch (error) {
    console.error('VIEW PRIVATE BOOK SHIPPING PROOF ERROR', error)
    if (res.headersSent) return res.destroy(error)
    return res.status(500).json({ ok: false, message: 'Unable to open shipping proof' })
  }
}

// Owner-only handler. The route must separately enforce requireAdmin.
// Private R2 object keys never leave the server, and only evidence attached
// to the matching book hold can be inspected.
export async function viewAdminBookShippingProof(req, res) {
  res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate')
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Vary', 'Authorization')

  if (String(req.admin?.role || '').toLowerCase() !== 'owner') {
    return res.status(403).json({ ok: false, message: 'Owner access is required' })
  }

  const holdId = String(req.params?.holdId || '')
  const proofId = String(req.params?.proofId || '')
  if (!UUID.test(holdId) || !UUID.test(proofId)) {
    return res.status(400).json({ ok: false, message: 'Invalid proof identifier' })
  }

  try {
    const record = await lookupHold(holdId)
    if (!record) return res.status(404).json({ ok: false, message: 'Shipping proof unavailable' })

    const attached = Array.isArray(record.hold.proof_refs) && record.hold.proof_refs.some(
      ref => ref && typeof ref === 'object' && String(ref.proof_id || '').toLowerCase() === proofId.toLowerCase()
    )
    if (!attached) return res.status(404).json({ ok: false, message: 'Shipping proof unavailable' })

    const { data: proof, error } = await supabase.from('author_store_book_shipping_proof_uploads')
      .select('hold_id,author_page_id,storage_key,mime_type,size_bytes,used_at')
      .eq('id', proofId)
      .eq('hold_id', record.hold.id)
      .eq('author_page_id', record.hold.author_page_id)
      .maybeSingle()
    if (error) throw error
    if (!proof?.used_at || !['image/jpeg', 'image/png', 'image/webp'].includes(proof.mime_type)) {
      return res.status(404).json({ ok: false, message: 'Shipping proof unavailable' })
    }

    const remote = await readPrivateBookShippingProof({
      authorPageId: proof.author_page_id,
      holdId,
      storageKey: proof.storage_key,
    })
    if (typeof remote?.Body?.pipe !== 'function') throw new Error('Private shipping proof stream unavailable')
    res.set('Content-Type', proof.mime_type)
    res.set('Content-Disposition', 'inline')
    if (Number.isSafeInteger(proof.size_bytes) && proof.size_bytes > 0) res.set('Content-Length', String(proof.size_bytes))
    remote.Body.on('error', streamError => res.destroy(streamError))
    res.on('close', () => remote.Body.destroy?.())
    return remote.Body.pipe(res)
  } catch (error) {
    console.error('ADMIN BOOK SHIPPING PROOF ERROR', { code: error?.code, message: error?.message })
    if (res.headersSent) return res.destroy(error)
    return res.status(500).json({ ok: false, message: 'Unable to open shipping proof' })
  }
}

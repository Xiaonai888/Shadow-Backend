import { createShadowAiPreOrderAccess } from '../shadowAi/shadowAiPreOrderAccess.service.js'
import { getPublicAuthorPreOrder } from '../authorPreOrderPublicCatalog.service.js'

export function receiptError(code, statusCode = 400) {
  return Object.assign(new Error(code), { code, statusCode })
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export function receiptId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw receiptError('RECEIPT_INVALID_ID')
  return value.toLowerCase()
}
export function createReceiptAccess({ db, now = Date.now, resolve = createShadowAiPreOrderAccess({ db }).resolve, getCampaign = getPublicAuthorPreOrder }) {
  async function chat({ readerId, conversationId }) {
    const actor = receiptId(readerId), id = receiptId(conversationId)
    try { return receiptId(await resolve({ actorUserId: actor, conversationId: id })) }
    catch (error) {
      if ([400,403,404].includes(error?.statusCode)) throw receiptError('RECEIPT_ACCESS_DENIED',403)
      throw receiptError('RECEIPT_ACCESS_UNAVAILABLE',503)
    }
  }
  async function available({ readerId, conversationId, campaignId }) {
    const authorId = await chat({ readerId, conversationId })
    const id = receiptId(campaignId)
    // Restrict author association before fetching the inventory snapshot.
    const { data, error } = await db.from('author_preorder_campaigns').select('id,author_page_id,status,open_at,close_at,published_at').eq('id',id).eq('author_page_id',authorId).maybeSingle().abortSignal(AbortSignal.timeout(5000))
    if (error) throw receiptError('RECEIPT_ACCESS_UNAVAILABLE',503)
    if (!data || data.status !== 'active' || !data.published_at || !(Date.parse(data.open_at) <= now() && Date.parse(data.close_at) > now())) throw receiptError('RECEIPT_CAMPAIGN_UNAVAILABLE',409)
    let record
    try { record = await getCampaign(id,{ includeDelivery:false }) }
    catch (error) { throw receiptError('RECEIPT_STOCK_UNAVAILABLE', error?.statusCode===404?409:503) }
    const inStock = record?.stock_snapshot_complete === true && Array.isArray(record.books) && record.books.some(book => ['standard','limited'].some(kind => {
      const e = book.editions?.[kind]
      return e?.enabled===true && e.stock_verified===true && Number.isSafeInteger(e.available) && e.available>0
    }))
    if (record?.author_page_id !== authorId || record?.status !== 'active' || !(Date.parse(record.open_at)<=now() && Date.parse(record.close_at)>now()) || !inStock) throw receiptError('RECEIPT_CAMPAIGN_UNAVAILABLE',409)
    return { readerId:receiptId(readerId), conversationId:receiptId(conversationId), authorId, campaignId:id }
  }
  return { chat, available }
}

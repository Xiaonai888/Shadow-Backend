// Reuse existing sendChatPush. Invoke after a successful receipt finish only.
// No image bytes, secrets, ABA details, message insertion, or payment changes.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const valid = value => typeof value === 'string' && UUID.test(value)
const safeLog = (logger, stage) => { try { logger?.warn?.('RECEIPT_CHAT_NOTICE_' + stage) } catch {} }

export function createReceiptChatNotice({ db, sendPush, logger = console } = {}) {
  if (typeof db?.rpc !== 'function' || typeof sendPush !== 'function') throw new TypeError('Receipt notice dependencies required')
  async function rpc(name, args) {
    const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(5000))
    if (error) throw new Error('RECEIPT_NOTICE_DATABASE_UNAVAILABLE')
    return data
  }
  return async function dispatch({ submissionId, readerId } = {}) {
    if (!valid(submissionId) || !valid(readerId)) return { state: 'invalid' }
    let claim
    try {
      claim = await rpc('shadow_receipt_claim_chat_notice_v1', {
        p_submission_id: submissionId.toLowerCase(), p_reader_id: readerId.toLowerCase(),
      })
    } catch { safeLog(logger, 'CLAIM_FAILED'); return { state: 'unavailable' } }
    if (claim === null) return { state: 'not_claimed' }
    let state = 'unknown'
    if (claim?.submissionId === submissionId.toLowerCase() && claim?.senderUserId === readerId.toLowerCase() &&
        valid(claim.recipientUserId) && claim.recipientUserId.toLowerCase() !== readerId.toLowerCase() && valid(claim.conversationId)) {
      try {
        const result = await sendPush({
          recipientUserId: claim.recipientUserId, recipientRole: 'author',
          senderUserId: claim.senderUserId, senderName: 'Shadow', conversationId: claim.conversationId,
          // Existing provider uses the same snippet in both languages.
          messageText: 'បានផ្ញើវិក្កយបត្រ / Payment receipt submitted',
        })
        state = result?.sent === true ? 'sent' :
          ['not_configured','no_subscribed_target','role_not_allowed','invalid_chat_target'].includes(result?.reason) ? 'skipped' :
          result?.reason === 'provider_error' ? 'failed' : 'unknown'
      } catch { safeLog(logger, 'PUSH_FAILED') }
    } else { safeLog(logger, 'INVALID_CLAIM') }
    // Never retry an ambiguous external delivery; receipt remains successfully saved.
    try {
      const done = await rpc('shadow_receipt_complete_chat_notice_v1', { p_submission_id: submissionId.toLowerCase(), p_state: state })
      if (done !== true) safeLog(logger, 'COMPLETION_NOT_RECORDED')
    } catch { safeLog(logger, 'COMPLETION_FAILED') }
    return { state }
  }
}

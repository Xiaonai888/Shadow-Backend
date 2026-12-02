// Admin author-store payment review. Keep order-status filtering separate from
// mutable payment state; an expired payment window is not proof of nonpayment.
const REVIEW_STATES = new Set(['waiting_payment', 'expired'])
const APPROVAL_STATES = new Set(['waiting_payment', 'expired', 'under_review'])
const TERMINAL_PAID_STATES = new Set(['confirmed', 'preparing', 'shipped', 'completed', 'refunded'])
const normalized = value => String(value || '').trim().toLowerCase()

export function applyAdminAuthorOrderFilter(query, status, normalStatuses, now = Date.now()) {
  const time = new Date(now).toISOString()
  if (status === 'waiting_payment') {
    return query.eq('status', 'waiting_payment').or(`expires_at.is.null,expires_at.gt.${time}`)
  }
  if (status === 'expired') {
    return query.or(`status.eq.expired,and(status.eq.waiting_payment,expires_at.lte.${time})`)
  }
  if (status === 'all') return query
  return query.eq('status', normalStatuses.includes(status) ? status : 'under_review')
}

export function isAdminAuthorUnresolvedFilter(status) {
  return REVIEW_STATES.has(status)
}

export function adminAuthorOrderTransitionError(order, nextStatus, note, expectedUpdatedAt, now = Date.now()) {
  const status = normalized(order?.status)
  const payment = normalized(order?.payment_status)
  const paid = payment === 'paid' || Boolean(order?.paid_at) || TERMINAL_PAID_STATES.has(status)
  const hasReference = Boolean(String(order?.aba_transaction_id || '').trim())
  const reason = String(note || '').trim()
  const expiry = Date.parse(order?.expires_at || '')
  const expired = status === 'expired' || (status === 'waiting_payment' && Number.isFinite(expiry) && expiry <= now)
  if (expectedUpdatedAt != null && String(expectedUpdatedAt) !== String(order?.updated_at || '')) {
    return 'Order changed. Refresh and verify the latest payment status.'
  }
  if (nextStatus === 'cancelled') {
    if (!expired || payment !== 'pending' || paid || hasReference) {
      return 'Only expired, unconfirmed orders without payment evidence may be cancelled here. Reconcile bank records first.'
    }
    if (!reason) return 'Detailed reason and confirmation of no bank payment are required.'
  }
  if (nextStatus === 'rejected') {
    if (status !== 'under_review' || paid || hasReference || payment !== 'pending') {
      return 'This order cannot be rejected as unpaid. Reconcile the recorded payment first.'
    }
    if (!reason) return 'Reject reason is required.'
  }
  if (nextStatus === 'confirmed') {
    if (!APPROVAL_STATES.has(status)) return 'This order is no longer awaiting approval. Refresh before continuing.'
    if (REVIEW_STATES.has(status)) {
      const items = Array.isArray(order?.items) ? order.items : []
      if (!items.length || !items.every(item => normalized(item.product_type) === 'book')) {
        return 'Use PDF Recovery to verify and release a pending or expired PDF payment.'
      }
      if (!reason) return 'Detailed reason and verified bank transaction reference are required.'
      if (!['pending', 'paid'].includes(payment)) return 'Reconcile the payment status before approval.'
    }
  }
  return null
}

// Compare the status and payment evidence read just before the update. If the
// Telegram listener or another admin changes the row first, no row is updated.
export function constrainAdminAuthorOrderUpdate(query, order) {
  for (const field of ['status', 'order_status', 'payment_status', 'paid_at', 'aba_transaction_id', 'updated_at']) {
    const value = order[field]
    query = value == null ? query.is(field, null) : query.eq(field, value)
  }
  return query
}

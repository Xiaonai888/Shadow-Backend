import { randomUUID } from 'node:crypto'

const PAID_STATES = new Set(['confirmed', 'preparing', 'shipped', 'completed'])
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const moneyCents = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 100)
const now = () => new Date().toISOString()
const STATUS = new Set(['sent','failed','not_linked','not_configured','review_required','pending','not_recorded'])

function reportsFor(order) {
  const reports = object(object(order.request_payload).pdf_telegram_reports)
  const state = key => {
    const entry = object(reports[key])
    if (key === 'author' && order.telegram_status === 'sent') return { ...entry, status: 'sent' }
    if (!STATUS.has(entry.status)) return { ...entry, status: 'not_recorded' }
    return entry
  }
  return { admin: state('admin'), author: state('author'), attempted_at: reports.attempted_at }
}

// Do not recompute the promotion. Verify and report the amounts committed by the SQL.
export function verifyManualPdfAccounting(order) {
  const items = Array.isArray(order?.items) ? order.items : []
  const gross = moneyCents(order?.total_usd)
  const fee = moneyCents(order?.platform_fee_usd)
  const income = moneyCents(order?.author_income_usd)
  if (!order?.id || !order?.author_page_id || !order?.buyer_id ||
    order.payment_status !== 'paid' || order.pdf_unlock_status !== 'unlocked' ||
    !PAID_STATES.has(String(order.order_status || order.status).toLowerCase()) ||
    items.length < 1 || items.length > 10 ||
    gross === null || fee === null || income === null || gross <= 0 || fee < 0 || income < 0 ||
    gross !== fee + income) return false
  const products = new Set()
  let itemGross = 0, itemFee = 0, itemIncome = 0
  for (const item of items) {
    const total = moneyCents(item.total_price)
    const platform = moneyCents(item.platform_fee_usd)
    const author = moneyCents(item.author_income_usd)
    if (String(item.product_type).toLowerCase() !== 'pdf' || Number(item.quantity) !== 1 ||
      !item.product_id || products.has(item.product_id) || [total, platform, author].some(v => v === null || v < 0) ||
      total !== platform + author) return false
    products.add(item.product_id)
    itemGross += total; itemFee += platform; itemIncome += author
  }
  return itemGross === gross && itemFee === fee && itemIncome === income
}

function notificationStatus(rows, key, expectedIncome) {
  const matching = (rows || []).filter(row => row?.metadata?.source_key === key)
  if (!matching.length) return 'missing'
  if (matching.length !== 1) return 'review_required'
  if (expectedIncome !== undefined && moneyCents(matching[0].metadata.author_income_usd) !== moneyCents(expectedIncome)) return 'review_required'
  return 'recorded'
}

async function readNotifications(db, order, page) {
  if (!page?.user_id || page.status !== 'active') return { order: 'unavailable', income: 'unavailable' }
  const keys = ['author-store-order-paid:' + order.order_id, 'author-store-income:' + order.order_id]
  const { data, error } = await db.from('author_page_notifications')
    .select('id,metadata').eq('author_page_id', order.author_page_id).eq('user_id', page.user_id)
    .in('metadata->>source_key', keys).limit(10)
  if (error) throw error
  return {
    order: notificationStatus(data, keys[0]),
    income: Number(order.author_income_usd) > 0 ? notificationStatus(data, keys[1], order.author_income_usd) : 'not_applicable',
  }
}

function canSend(entry, { automatic, firstAttempt, attempted }) {
  if (entry.status === 'sent') return false
  if (entry.status === 'not_linked' || entry.status === 'not_configured' || (entry.status === 'failed' && entry.retry_safe === true)) return true
  if (entry.attempted_at || attempted) return false
  if (entry.status === 'not_recorded' || entry.status === 'pending') return true
  // Some installed manual-payment SQL versions reserve a new sale with review_required.
  // Only the immediate successful fresh release may send that unattempted reservation.
  return entry.status === 'review_required' && automatic && firstAttempt
}

export function selectManualPdfRecipients(order, { automatic = false, firstAttempt = false } = {}) {
  const reports = reportsFor(order)
  return ['admin','author'].filter(key => canSend(reports[key], {
    automatic, firstAttempt, attempted: reports.attempted_at,
  }))
}

function publicSummary(order, notifications, page, { uncertain = false, processing = false, accountingOk = true } = {}) {
  const raw = reportsFor(order)
  const normalized = key => {
    const entry = raw[key]
    if (entry.status === 'sent') return 'sent'
    if (processing) return 'processing'
    if (uncertain || (entry.status === 'failed' && entry.retry_safe !== true)) return 'review_required'
    if (key === 'author' && page && !String(page.telegram_chat_id || '').trim() &&
      ['not_recorded','not_linked','pending'].includes(entry.status)) return 'not_linked'
    return entry.status
  }
  const admin = normalized('admin'), author = normalized('author')
  const notificationsOk = notifications.order === 'recorded' && ['recorded','not_applicable'].includes(notifications.income)
  const authorOk = author === 'sent' || author === 'not_linked'
  const warning = !accountingOk || uncertain || processing || !notificationsOk || admin !== 'sent' || !authorOk
  const safeMissingReport = selectManualPdfRecipients(order).some(key => key === 'admin' || Boolean(String(page?.telegram_chat_id || '').trim()))
  const safeMissingNotification = [notifications.order, notifications.income].some(v => v === 'missing' || v === 'unavailable' || v === 'unverified')
  return {
    payment: 'confirmed', pdf_access: 'unlocked',
    accounting: accountingOk ? 'recorded' : 'review_required',
    author_income_usd: order.author_income_usd, platform_fee_usd: order.platform_fee_usd,
    notifications, telegram: { admin, author },
    review_required: uncertain || processing || !accountingOk || admin === 'review_required' || author === 'review_required' ||
      Object.values(notifications).includes('review_required'),
    retry_allowed: accountingOk && !uncertain && !processing && (safeMissingReport || safeMissingNotification),
    report_warning: warning,
  }
}

async function readOrder(db, id) {
  const { data, error } = await db.from('author_store_orders')
    .select('*,items:author_store_order_items(*)').eq('id', id).single()
  if (error) throw error
  return data
}

export function unavailableManualPdfReport() {
  return { payment: 'confirmed', pdf_access: 'unlocked', accounting: 'unverified',
    notifications: { order: 'unverified', income: 'unverified' },
    telegram: { admin: 'unverified', author: 'unverified' },
    retry_allowed: false, report_warning: true, review_required: true }
}

// Read-only status for Order Recovery, including older manual orders. Never
// adopt an untracked historical order for automatic sending.
export async function inspectAdminManualPdfReport({ db, publicId }) {
  const { data: order, error } = await db.from('author_store_orders')
    .select('*,items:author_store_order_items(*)').eq('order_id', publicId).maybeSingle()
  if (error) throw error
  if (!order || order.payment_status !== 'paid' || order.pdf_unlock_status !== 'unlocked') return null
  const settlement = await db.from('author_store_pdf_manual_settlements')
    .select('buyer_id,verified_amount_usd').eq('order_id', order.id).maybeSingle()
  if (settlement.error) throw settlement.error
  if (!settlement.data || settlement.data.buyer_id !== order.buyer_id ||
    moneyCents(settlement.data.verified_amount_usd) === null ||
    moneyCents(settlement.data.verified_amount_usd) !== moneyCents(order.total_usd)) return null

  let page = null
  let notifications = { order: 'unverified', income: 'unverified' }
  try {
    const result = await db.from('author_pages').select('id,user_id,status,telegram_chat_id')
      .eq('id', order.author_page_id).maybeSingle()
    if (result.error) throw result.error
    page = result.data
    notifications = await readNotifications(db, order, page)
  } catch {
    // Read failure is not proof that the notification was never delivered.
  }
  const attempt = object(object(order.request_payload).manual_pdf_report_attempt)
  const tracked = Boolean(attempt.id)
  const summary = publicSummary(order, notifications, page, {
    processing: attempt.state === 'processing',
    uncertain: attempt.state === 'review_required',
    accountingOk: verifyManualPdfAccounting(order) && Boolean(order.updated_at),
  })
  // A historical order might already have been sent manually. Do not display
  // a retry button for orders that the automatic coordinator never tracked.
  return { ...summary, tracked, retry_allowed: tracked && summary.retry_allowed }
}

// Invoked only after a committed, authorized manual settlement. No payment RPC,
// entitlement creation, or balance change can be executed by this coordinator.
export async function completeAdminManualPdfReport({ db, orderRowId, notify, send, automatic = false, confirmation = null }) {
  let order = await readOrder(db, orderRowId)
  let notifications = { order: 'unverified', income: 'unverified' }
  let page = null
  const previous = object(order.request_payload).manual_pdf_report_attempt
  const accountingOk = verifyManualPdfAccounting(order)
  if (!accountingOk || !order.updated_at) return publicSummary(order, notifications, page, { accountingOk: false })
  if (previous?.state === 'processing' || previous?.state === 'review_required') {
    // An interrupted external request might have delivered. Human review, not a blind retry.
    return publicSummary(order, notifications, page, { processing: previous.state === 'processing', uncertain: previous.state === 'review_required' })
  }
  if (!automatic && !previous?.id) {
    return publicSummary(order, notifications, page, { uncertain: true })
  }
  const attemptId = randomUUID()
  const startedAt = now()
  const nextPayload = { ...object(order.request_payload),
    manual_pdf_report_attempt: { id: attemptId, state: 'processing', started_at: startedAt },
    ...(confirmation ? { manual_pdf_confirmation: confirmation } : {}) }
  let claim = db.from('author_store_orders').update({ request_payload: nextPayload, updated_at: startedAt })
    .eq('id', order.id).eq('updated_at', order.updated_at)
  // Also compare the previous attempt ID, so same-millisecond requests cannot both claim.
  claim = previous?.id ? claim.eq('request_payload->manual_pdf_report_attempt->>id', previous.id)
    : claim.is('request_payload->manual_pdf_report_attempt->>id', null)
  const { data: claimed, error: claimError } = await claim.select('id,request_payload,updated_at').maybeSingle()
  if (claimError) throw claimError
  if (!claimed) return publicSummary(order, notifications, page, { processing: true })
  order = { ...order, ...claimed }
  let uncertain = false
  let sending = false
  try {
    const result = await db.from('author_pages').select('id,user_id,status,telegram_chat_id')
      .eq('id', order.author_page_id).maybeSingle()
    if (result.error) throw result.error
    page = result.data
    try {
      notifications = await readNotifications(db, order, page)
      const missingTypes = ['order','income'].filter(type => notifications[type] === 'missing')
      if (missingTypes.length) {
        await notify(order, { types: missingTypes })
        notifications = await readNotifications(db, order, page)
      }
    } catch {
      // A failed notification must not prevent the completed-sale Telegram report.
      notifications = { order: 'unverified', income: 'unverified' }
    }
    const recipients = selectManualPdfRecipients(order, { automatic, firstAttempt: !previous?.id })
    if (recipients.length) {
      sending = true
      await send(order, { onlyRecipients: recipients })
      order = await readOrder(db, orderRowId)
      if (order.request_payload?.manual_pdf_report_attempt?.id !== attemptId) throw new Error('MANUAL_PDF_REPORT_CLAIM_CHANGED')
      sending = false
    }
  } catch {
    uncertain = sending
    // Leave persisted report results intact; if delivery is ambiguous, do not retry blindly.
    try { order = await readOrder(db, orderRowId) } catch { return unavailableManualPdfReport() }
  }

  if (order.request_payload?.manual_pdf_report_attempt?.id !== attemptId) return unavailableManualPdfReport()
  const summary = publicSummary(order, notifications, page, { uncertain })
  const finishedAt = now()
  const finalPayload = { ...object(order.request_payload),
    manual_pdf_report_attempt: { id: attemptId, started_at: startedAt, finished_at: finishedAt,
      state: uncertain ? 'review_required' : (summary.report_warning ? 'attention' : 'complete') } }
  const { data: finished, error: finishError } = await db.from('author_store_orders')
    .update({ request_payload: finalPayload, updated_at: finishedAt })
    .eq('id', order.id).eq('updated_at', order.updated_at)
    .eq('request_payload->manual_pdf_report_attempt->>id', attemptId)
    .select('id').maybeSingle()
  if (finishError || !finished) return unavailableManualPdfReport()
  return summary
}

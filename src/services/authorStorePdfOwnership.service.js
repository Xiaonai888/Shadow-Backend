import { supabase } from '../config/supabase.js'

const MAX_PRODUCTS = 30
// Internal, server-only recommendation lookups may inspect two batches at once.
// Checkout and public ownership endpoints retain the original 30-product limit.
const MAX_RECOMMENDATION_PRODUCTS = 60
const PDF_PAYMENT_WINDOW_MS = 15 * 60 * 1000
const PAID_STATUSES = new Set(['confirmed', 'preparing', 'shipped', 'completed'])
const ENDED_STATUSES = new Set(['cancelled', 'canceled', 'rejected', 'refunded', 'failed', 'amount_mismatch', 'expired'])

function normalizedIds(values, maximum = MAX_PRODUCTS) {
  if (!Array.isArray(values) || !values.length || values.length > maximum) {
    const error = new Error(`Select between 1 and ${maximum} products.`)
    error.statusCode = 400
    throw error
  }
  const ids = values.map((value) => String(value || '').trim())
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (ids.some((id) => !uuid.test(id))) {
    const error = new Error('Invalid product ID.')
    error.statusCode = 400
    throw error
  }
  return [...new Set(ids)]
}

function normalizeOrder(order) {
  const method = String(order.request_payload?.payment_method || '').toLowerCase()
  return {
    order_id: order.order_id || '',
    status: String(order.status || '').toLowerCase(),
    payment_status: String(order.payment_status || '').toLowerCase(),
    pdf_unlock_status: String(order.pdf_unlock_status || '').toLowerCase(),
    payment_method: method.includes('binance') ? 'binance' : 'aba',
    created_at: order.created_at || null,
    expires_at: order.expires_at || null,
  }
}

function pdfPendingDeadline(order) {
  const expiry = Date.parse(String(order?.expires_at || ''))
  const created = Date.parse(String(order?.created_at || ''))
  const minDeadline = Number.isFinite(created) ? created + PDF_PAYMENT_WINDOW_MS : NaN
  if (!Number.isFinite(expiry) && !Number.isFinite(minDeadline)) return NaN
  return Math.max(Number.isFinite(expiry) ? expiry : 0, Number.isFinite(minDeadline) ? minDeadline : 0)
}

function isSharedAbaOrder(order) {
  return String(order?.request_payload?.payment_method || '').toLowerCase() === 'aba_payment_link'
}

function needsSharedAbaReview(order, now) {
  if (!isSharedAbaOrder(order)) return false
  const status = String(order?.status || '').toLowerCase()
  const paymentStatus = String(order?.payment_status || '').toLowerCase()
  if (paymentStatus !== 'pending') return false
  if (status === 'expired') return true
  if (status !== 'waiting_payment') return false
  const deadline = pdfPendingDeadline(order)
  return Number.isFinite(deadline) && deadline <= now
}

function isUnverifiedExpiredOrder(order, now) {
  if (String(order?.status || '').toLowerCase() !== 'waiting_payment' ||
      String(order?.payment_status || '').toLowerCase() !== 'pending') return false
  const deadline = pdfPendingDeadline(order)
  return Number.isFinite(deadline) && deadline <= now
}

async function loadAuthorStorePdfOwnership(buyerId, rawProductIds, maxProducts) {
  const userId = String(buyerId || '').trim()
  if (!userId) {
    const error = new Error('Sign in required.')
    error.statusCode = 401
    throw error
  }
  const ids = normalizedIds(rawProductIds, maxProducts)
  const { data: products, error: productsError } = await supabase
    .from('author_store_products')
    .select('id, product_type')
    .in('id', ids)
  if (productsError) throw productsError
  if ((products || []).length !== ids.length) {
    const error = new Error('One or more products were not found.')
    error.statusCode = 404
    throw error
  }
  const pdfIds = new Set((products || [])
    .filter((product) => String(product.product_type || '').toLowerCase() === 'pdf')
    .map((product) => String(product.id)))
  const state = new Map(ids.map((id) => [id, {
    product_id: id,
    product_type: pdfIds.has(id) ? 'pdf' : 'book',
    state: 'available',
    order_id: null,
  }]))
  if (!pdfIds.size) return [...state.values()]

  const activeIds = [...pdfIds]
  // The original per-30 order cap stays unchanged for checkout. A 60-item
  // recommendation lookup receives a proportional cap, never a smaller one.
  const orderLimit = 300 * Math.ceil(ids.length / MAX_PRODUCTS)
  const [grantsResult, ordersResult] = await Promise.all([
    supabase
      .from('author_store_reader_downloads')
      .select('product_id, order_id')
      .eq('buyer_id', userId)
      .in('product_id', activeIds),
    supabase
      .from('author_store_orders')
      .select('id,order_id,status,payment_status,pdf_unlock_status,created_at,expires_at,request_payload,items:author_store_order_items!inner(product_id,product_type)')
      .eq('buyer_id', userId)
      .in('items.product_id', activeIds)
      .order('created_at', { ascending: false })
      .limit(orderLimit),
  ])
  if (grantsResult.error) throw grantsResult.error
  if (ordersResult.error) throw ordersResult.error

  const grants = grantsResult.data || []
  const orders = ordersResult.data || []
  const grantedOrderIds = [...new Set(grants.map((grant) => grant.order_id).filter(Boolean))]
  const { data: linkedOrders, error: linkedError } = grantedOrderIds.length
    ? await supabase
      .from('author_store_orders')
      .select('id,order_id,status,payment_status,pdf_unlock_status,created_at,expires_at,request_payload')
      .eq('buyer_id', userId)
      .in('id', grantedOrderIds)
    : { data: [], error: null }
  if (linkedError) throw linkedError
  const linkedMap = new Map((linkedOrders || []).map((order) => [String(order.id), order]))
  const now = Date.now()

  for (const id of activeIds) {
    const itemOrders = orders.filter((order) => Array.isArray(order.items)
      && order.items.some((item) => String(item.product_id) === id
        && String(item.product_type || '').toLowerCase() === 'pdf'))
    const grant = grants.find((row) => String(row.product_id) === id)
    const linkedOrder = grant ? linkedMap.get(String(grant.order_id)) : null
    const paidOrder = itemOrders.find((order) => String(order.payment_status || '').toLowerCase() === 'paid'
      && PAID_STATUSES.has(String(order.status || '').toLowerCase())
      && String(order.pdf_unlock_status || '').toLowerCase() === 'unlocked')
    const anyPaid = itemOrders.find((order) => String(order.payment_status || '').toLowerCase() === 'paid')

    const linkedOrderIsValid = Boolean(linkedOrder
      && String(linkedOrder.payment_status || '').toLowerCase() === 'paid'
      && PAID_STATUSES.has(String(linkedOrder.status || '').toLowerCase())
      && String(linkedOrder.pdf_unlock_status || '').toLowerCase() === 'unlocked')

    const ownedOrder = linkedOrderIsValid ? linkedOrder : paidOrder
    if (grant && ownedOrder) {
      state.set(id, {
        ...state.get(id),
        state: 'purchased',
        ...normalizeOrder(ownedOrder),
      })
    } else if (grant || paidOrder || anyPaid) {
      const source = paidOrder || anyPaid || linkedOrder
      state.set(id, {
        ...state.get(id),
        state: 'access_recovery',
        ...(source ? normalizeOrder(source) : {}),
      })
    } else {
      const pending = itemOrders.find((order) => {
        if (needsSharedAbaReview(order, now)) return true
        if (ENDED_STATUSES.has(String(order.status || '').toLowerCase())) return false
        return !isUnverifiedExpiredOrder(order, now)
      })
      if (pending) {
        state.set(id, {
          ...state.get(id),
          state: needsSharedAbaReview(pending, now) ? 'payment_recheck_required' : 'checking_payment',
          ...normalizeOrder(pending),
        })
      }
    }
  }
  return [...state.values()]
}

// Public and checkout callers remain strictly limited to 30 product IDs.
export async function getAuthorStorePdfOwnership(buyerId, rawProductIds) {
  return loadAuthorStorePdfOwnership(buyerId, rawProductIds, MAX_PRODUCTS)
}

// Internal use by Smart PDF recommendation/delivery only. No cache: payment
// and ownership state must be rechecked on every selection and at checkout.
export async function getSmartPdfRecommendationOwnership(buyerId, rawProductIds) {
  return loadAuthorStorePdfOwnership(buyerId, rawProductIds, MAX_RECOMMENDATION_PRODUCTS)
}

export function authorStorePdfCheckoutDecision(states) {
  const restricted = states.filter((item) => item.product_type === 'pdf' && item.state !== 'available')
  if (!restricted.length) return null
  const purchased = restricted.filter((item) => item.state === 'purchased')
  const recovery = restricted.filter((item) => item.state === 'access_recovery')
  const recheck = restricted.filter((item) => item.state === 'payment_recheck_required')
  const pending = restricted.filter((item) => item.state === 'checking_payment')
  const code = purchased.length ? 'PDF_ALREADY_PURCHASED'
    : recovery.length ? 'PDF_ACCESS_RECOVERY_REQUIRED'
      : recheck.length ? 'PDF_PAYMENT_RECHECK_REQUIRED'
        : 'PDF_PAYMENT_PENDING'
  const message = purchased.length
    ? 'You already own this PDF. Open it from your Library.'
    : recovery.length
      ? 'Your payment needs PDF access recovery. Do not pay again.'
      : recheck.length
        ? 'Your previous payment requires verification. Please do not pay again.'
        : 'Your previous PDF payment is being checked. Do not pay again.'
  return {
    ok: false,
    code,
    message,
    library_path: '/library',
    products: restricted,
    pending_order_id: (recheck[0] || pending[0])?.order_id || null,
  }
}

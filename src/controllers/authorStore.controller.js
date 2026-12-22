import crypto from 'crypto'
import { verifyAdminPasskeyPin } from '../services/adminPasskeyPin.service.js'
import {
  notifyNewAuthorStoreWithdrawal,
  notifyAuthorStoreWithdrawalStatus,
} from '../services/withdrawalTelegramReport.service.js'
import { orderPaymentReportIdentityLines } from '../services/telegram.service.js'
import { supabase } from '../config/supabase.js'
import { claimSellerVerifiedAba } from '../services/sellerPdfVerifiedAba.service.js'
import {
  verifyStoreOwnerPin,
  storeReceiptPath,
  verifySavedStoreWithdrawalReceipt,
} from './adminAuthorStoreWithdrawalWorkflow.controller.js'
import {
  createAuthorStorePaidNotificationsSafely,
} from '../services/authorStorePageNotifications.service.js'
import {
  answerAuthorStoreCallbackQuery,
  editAuthorStoreTelegramMessage,
  html,
  sendTelegramMessage,
  sendAuthorStoreTelegramMessage,
} from '../services/telegram.service.js'
const PRODUCT_TYPES = new Set(['book', 'pdf'])
const PRODUCT_STATUSES = new Set(['draft', 'active', 'hidden'])
import { handleCallbackQuery } from './telegramPayments.controller.js'
import { applyDiscoverAuthorStoreCheckoutPrices, buildAuthorStoreCheckoutAttribution } from '../services/discoverAuthorStoreCheckoutPricing.service.js'
import { attachSellerPdfCheckoutFundingSnapshot, sellerPdfFinanceOrderMills, sellerPdfMillsToCents } from '../services/sellerPdfCheckoutSnapshot.service.js'
import { getSellerPdfAuthorShareSnapshot } from '../services/authorRevenue.service.js'
import { enrichPurchasedPdfVersions } from '../services/authorStorePdfVersion.service.js'
import { createPurchasedPdfPageHandler } from '../services/authorStorePdfProtectionHttp.service.js'
import { createProtectedAuthorStoreDeleteHandler } from './authorStorePdfProtectionDelete.controller.js'

const purchasedPdfPageHandler = createPurchasedPdfPageHandler(supabase)
const protectedProductDeleteHandler = createProtectedAuthorStoreDeleteHandler(supabase)
import {
  applyAdminAuthorOrderFilter,
  isAdminAuthorUnresolvedFilter,
  adminAuthorOrderTransitionError,
  constrainAdminAuthorOrderUpdate,
} from '../services/authorStoreAdminOrderReview.service.js'

function normalizePageUsername(username) {
  return String(username || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
}

function cleanText(value, fallback = '') {
  return String(value ?? fallback).trim()
}

function cleanNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function cleanInteger(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback
}
function cleanBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value

  if (typeof value === 'number') {
    return value === 1
  }

  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()

    if (['true', '1', 'yes', 'on'].includes(text)) return true
    if (['false', '0', 'no', 'off', ''].includes(text)) return false
  }

  return fallback
}

function isSoldOutSystemCategory(value) {
  return cleanText(value).toLowerCase() === 'sold out'
}

function cleanStorySettings(value) {
  if (!Array.isArray(value)) return []
  const selected = []
  const seen = new Set()
  for (const candidate of value) {
    if (typeof candidate !== 'string') continue
    const item = candidate.trim().slice(0, 80)
    if (!item || seen.has(item.toLowerCase())) continue
    seen.add(item.toLowerCase())
    selected.push(item)
    if (selected.length === 6) break
  }
  return selected
}

function cleanGalleryImages(value) {
  const images = Array.isArray(value) ? value : []

  return images
    .map((item) => {
      if (typeof item === 'string') {
        return {
          url: item.trim(),
          name: '',
        }
      }

      return {
        url: cleanText(item?.url || item?.image_url || item?.imageUrl),
        name: cleanText(item?.name || item?.file_name || item?.fileName),
      }
    })
    .filter((item) => item.url)
    .slice(0, 5)
}

const DEFAULT_AUTHOR_STORE_DELIVERY_SETTINGS = [
  {
    company_key: 'jnt',
    company_name: 'J&T Express',
    short_name: 'J&T',
    fee_usd: 2,
    is_active: true,
    sort_order: 0,
  },
  {
    company_key: 'vet',
    company_name: 'VET Express',
    short_name: 'VET',
    fee_usd: 2,
    is_active: true,
    sort_order: 1,
  },
]

function publicDeliverySetting(setting) {
  return {
    id: setting.id || '',
    company_key: setting.company_key || '',
    company_name: setting.company_name || '',
    short_name: setting.short_name || '',
    fee_usd: Number(setting.fee_usd || 0),
    is_active: Boolean(setting.is_active),
    sort_order: Number(setting.sort_order || 0),
  }
}

function mergeDeliverySettings(settings) {
  const map = new Map((settings || []).map((setting) => [setting.company_key, setting]))

  return DEFAULT_AUTHOR_STORE_DELIVERY_SETTINGS.map((defaultSetting) => {
    const saved = map.get(defaultSetting.company_key)
    return publicDeliverySetting(saved || defaultSetting)
  })
}

export async function getAuthorCheckoutDeliverySettings(authorPageId) {
  const [standardResult, customResult] = await Promise.all([
    supabase
      .from('author_store_delivery_settings')
      .select('company_key,fee_usd,is_active')
      .eq('author_page_id', authorPageId)
      .in('company_key', ['jnt', 'vet'])
      .limit(2),
    supabase
      .from('author_store_custom_delivery_companies')
      .select('company_name,fee_usd,logo_url,is_active')
      .eq('author_page_id', authorPageId)
      .maybeSingle(),
  ])

  if (standardResult.error) throw standardResult.error
  if (customResult.error) throw customResult.error

  const standardMap = new Map(
    (standardResult.data || []).map((setting) => [setting.company_key, setting])
  )

  const settings = DEFAULT_AUTHOR_STORE_DELIVERY_SETTINGS.map((original) => {
    const saved = standardMap.get(original.company_key)
    const fee = Number(saved?.fee_usd ?? original.fee_usd)

    if (!Number.isFinite(fee) || fee < 0 || fee > 9999.99) {
      throw new Error('Invalid saved delivery fee')
    }

    return {
      ...publicDeliverySetting(original),
      fee_usd: fee,
      is_active: saved?.is_active !== false,
      logo_url: '',
    }
  }).filter((setting) => setting.is_active)

  const custom = customResult.data

  if (custom?.is_active === true) {
    const fee = Number(custom.fee_usd)
    const name = String(custom.company_name || '').trim()
    const logoUrl = String(custom.logo_url || '').trim()

    if (
      !name ||
      name.length > 80 ||
      !Number.isFinite(fee) ||
      fee < 0 ||
      fee > 9999.99 ||
      !/^https:\/\//i.test(logoUrl)
    ) {
      throw new Error('Invalid custom delivery company settings')
    }

    settings.push({
      company_key: 'custom',
      company_name: name,
      short_name: name,
      fee_usd: fee,
      is_active: true,
      logo_url: logoUrl,
      sort_order: 2,
    })
  }

  return settings
}

function publicProduct(product) {
  if (!product) return null

  return {
    id: product.id,
    author_page_id: product.author_page_id,
    user_id: product.user_id,
    product_type: product.product_type || 'book',
    type: product.product_type === 'pdf' ? 'PDF' : 'Book',
    title: product.title || '',
    author_name: product.author_name || '',
    publisher: product.publisher || '',
    novel_type: product.novel_type || '',
    story_settings: cleanStorySettings(product.story_settings),
    category: product.category || 'New Release',
    genre: product.genre || '',
    description: product.description || '',
    cover_type: product.cover_type || '',
    sort_order: Number(product.sort_order || 0),
    best_seller: Boolean(product.best_seller),
    discount: Boolean(product.discount),
    original_price: Number(product.original_price || 0),
    sale_price: Number(product.sale_price || 0),
    status: product.status || 'draft',
    cover_url: product.cover_url || '',
    stock_quantity: Number(product.stock_quantity || 0),
    stock_status:
      product.product_type === 'pdf'
        ? 'digital'
        : product.pre_order
          ? 'pre_order'
          : Number(product.stock_quantity || 0) > 0
            ? 'in_stock'
            : 'sold_out',
    paper_type: product.paper_type || '',
    book_condition: product.book_condition || 'New',
    quality_percent: product.quality_percent,
    delivery_note: product.delivery_note || '',
    pre_order: Boolean(product.pre_order),
    pdf_file_url: product.pdf_file_url || '',
    pdf_file_name: product.pdf_file_name || '',
    pdf_version: product.pdf_version || 0,
    pdf_updated_at: product.pdf_updated_at || null,
    pdf_update_note: product.pdf_update_note || '',
    page_count: Number(product.page_count || 0),
    access_rule: product.access_rule || '',
    created_at: product.created_at,
    updated_at: product.updated_at,
    gallery_images: cleanGalleryImages(product.gallery_images),
  }
}

export async function getMyAuthorStoreReaderDownloads(req, res) {
  if (req.query?.limit !== undefined || req.query?.cursor !== undefined) {
    return purchasedPdfPageHandler(req, res)
  }

  res.set('Cache-Control', 'private, no-store')
  try {
    const userId = req.user?.user_id || req.user?.id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const { data, error } = await supabase
      .from('author_store_reader_downloads')
      .select('*')
      .eq('buyer_id', userId)
      .order('created_at', { ascending: false })

    if (error) throw error

    return res.status(200).json({
      ok: true,
      downloads: await enrichPurchasedPdfVersions(supabase, data || []),
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE READER DOWNLOADS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load downloads',
      error: error.message,
    })
  }
}

function isPaidAuthorStoreOrder(order) {
  const paymentStatus = String(order?.payment_status || '').toLowerCase()
  const status = String(order?.status || order?.order_status || '').toLowerCase()

  return paymentStatus === 'paid' || ['confirmed', 'preparing', 'shipped', 'completed'].includes(status)
}

function summarizeAuthorStoreProducts(products) {
  return {
    total_products: products.length,
    pdf_count: products.filter((product) => product.product_type === 'pdf').length,
    book_count: products.filter((product) => product.product_type === 'book').length,
    active_products: products.filter((product) => product.status === 'active').length,
    hidden_products: products.filter((product) => product.status === 'hidden').length,
    draft_products: products.filter((product) => product.status === 'draft').length,
  }
}

function summarizeAuthorStoreOrders(orders) {
  const paidOrders = orders.filter(isPaidAuthorStoreOrder)

  return {
    total_orders: orders.length,
    paid_orders: paidOrders.length,
    gross_sales_usd: Number(paidOrders.reduce((sum, order) => sum + Number(order.product_subtotal_usd || order.total_amount_usd || order.total_usd || 0), 0).toFixed(2)),
    author_income_usd: Number(paidOrders.reduce((sum, order) => sum + Number(order.author_income_usd || 0), 0).toFixed(2)),
  }
}

function buildAdminAuthorStore(authorPage, user, products, orders) {
  return {
    author_page: {
      id: authorPage.id,
      user_id: authorPage.user_id,
      page_name: authorPage.page_name || '',
      page_username: authorPage.page_username || '',
      status: authorPage.status || '',
      avatar_url: authorPage.avatar_url || authorPage.profile_image_url || authorPage.logo_url || '',
      telegram_chat_id: authorPage.telegram_chat_id || '',
      telegram_chat_title: authorPage.telegram_chat_title || '',
      created_at: authorPage.created_at,
      updated_at: authorPage.updated_at,
    },
    author_user: user || null,
    ...summarizeAuthorStoreProducts(products),
    ...summarizeAuthorStoreOrders(orders),
  }
}

export async function getAdminAuthorStoreStores(req, res) {
  try {
    const page = Math.max(Number(req.query.page || 1), 1)
    const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100)
    const q = String(req.query.q || '').trim().toLowerCase()

    const { data: authorPages, error: authorPagesError } = await supabase
      .from('author_pages')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1000)

    if (authorPagesError) throw authorPagesError

    const authorPageIds = [...new Set((authorPages || []).map((item) => item.id).filter(Boolean))]
    const userIds = [...new Set((authorPages || []).map((item) => item.user_id).filter(Boolean))]

    const { data: products, error: productsError } = authorPageIds.length
      ? await supabase.from('author_store_products').select('*').in('author_page_id', authorPageIds).order('created_at', { ascending: false }).limit(10000)
      : { data: [], error: null }

    if (productsError) throw productsError

    const { data: orders, error: ordersError } = authorPageIds.length
      ? await supabase.from('author_store_orders').select('*').in('author_page_id', authorPageIds).order('created_at', { ascending: false }).limit(10000)
      : { data: [], error: null }

    if (ordersError) throw ordersError

    const { data: users, error: usersError } = userIds.length
      ? await supabase.from('users').select('id, name, username, email').in('id', userIds)
      : { data: [], error: null }

    if (usersError) throw usersError

    const userMap = new Map((users || []).map((user) => [String(user.id), user]))
    const productsByPage = new Map()
    const ordersByPage = new Map()

    for (const product of products || []) {
      const key = String(product.author_page_id)
      productsByPage.set(key, [...(productsByPage.get(key) || []), product])
    }

    for (const order of orders || []) {
      const key = String(order.author_page_id)
      ordersByPage.set(key, [...(ordersByPage.get(key) || []), order])
    }

    const stores = (authorPages || []).map((authorPage) => {
      const key = String(authorPage.id)
      return buildAdminAuthorStore(
        authorPage,
        userMap.get(String(authorPage.user_id)) || null,
        productsByPage.get(key) || [],
        ordersByPage.get(key) || []
      )
    })

    const filteredStores = q
      ? stores.filter((store) => {
          const text = [
            store.author_page.id,
            store.author_page.page_name,
            store.author_page.page_username,
            store.author_page.status,
            store.author_user?.name,
            store.author_user?.username,
            store.author_user?.email,
          ].filter(Boolean).join(' ').toLowerCase()

          return text.includes(q)
        })
      : stores

    const total = filteredStores.length
    const from = (page - 1) * limit
    const to = from + limit
    const pagedStores = filteredStores.slice(from, to)

    return res.status(200).json({
      ok: true,
      stores: pagedStores,
      page,
      limit,
      total,
      shown: pagedStores.length,
      total_pages: Math.max(Math.ceil(total / limit), 1),
      has_next: to < total,
      has_prev: page > 1,
    })
  } catch (error) {
    console.error('GET ADMIN AUTHOR STORES ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load author stores',
    })
  }
}

export async function getAdminAuthorStoreStoreDetails(req, res) {
  try {
    const authorPageId = req.params.authorPageId

    if (!authorPageId) {
      return res.status(400).json({ ok: false, message: 'Author Page ID is required' })
    }

    const { data: authorPage, error: authorPageError } = await supabase
      .from('author_pages')
      .select('*')
      .eq('id', authorPageId)
      .maybeSingle()

    if (authorPageError) throw authorPageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author Page not found' })
    }

    const { data: user, error: userError } = authorPage.user_id
      ? await supabase.from('users').select('id, name, username, email').eq('id', authorPage.user_id).maybeSingle()
      : { data: null, error: null }

    if (userError) throw userError

    const { data: products, error: productsError } = await supabase
      .from('author_store_products')
      .select('*')
      .eq('author_page_id', authorPageId)
      .order('created_at', { ascending: false })

    if (productsError) throw productsError

    const { data: orders, error: ordersError } = await supabase
      .from('author_store_orders')
      .select('*')
      .eq('author_page_id', authorPageId)
      .order('created_at', { ascending: false })
      .limit(1000)

    if (ordersError) throw ordersError

    return res.status(200).json({
      ok: true,
      store: buildAdminAuthorStore(authorPage, user || null, products || [], orders || []),
      products: (products || []).map(publicProduct),
      orders: orders || [],
    })
  } catch (error) {
    console.error('GET ADMIN AUTHOR STORE DETAILS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load author store details',
    })
  }
}

function publicAuthorStoreTelegramSettings(page = {}) {
  return {
    bot_username: String(process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@+/, '').trim(),
    chat_id: String(page.telegram_chat_id || ''),
    chat_title: String(page.telegram_chat_title || ''),
    linked_at: page.telegram_linked_at || null,
  }
}

async function getMyAuthorPage(userId) {
  const { data, error } = await supabase
    .from('author_pages')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()

  if (error) throw error

  return data
}

async function createUniqueTelegramLinkToken() {
  const now = new Date().toISOString()

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const token = crypto.randomBytes(12).toString('hex')

    const { data, error } = await supabase
      .from('author_pages')
      .select('id')
      .eq('telegram_link_token', token)
      .gt('telegram_link_expires_at', now)
      .maybeSingle()

    if (error) throw error
    if (!data) return token
  }

  throw new Error('Failed to generate Telegram link token')
}


const AUTHOR_WITHDRAWAL_RETENTION_MONTHS = Number(process.env.AUTHOR_WITHDRAWAL_RETENTION_MONTHS || 12)
const AUTHOR_WITHDRAWAL_COMPLETED_STATUSES = ['paid', 'rejected', 'cancelled']

function getAuthorWithdrawalRetentionCutoff() {
  const months = Number.isFinite(AUTHOR_WITHDRAWAL_RETENTION_MONTHS)
    ? Math.max(1, AUTHOR_WITHDRAWAL_RETENTION_MONTHS)
    : 12

  const date = new Date()
  date.setMonth(date.getMonth() - months)
  return date.toISOString()
}

async function archiveExpiredAuthorStoreWithdrawals() {
  const now = new Date().toISOString()
  const cutoff = getAuthorWithdrawalRetentionCutoff()

  const { error } = await supabase
    .from('author_store_withdrawal_requests')
    .update({
      archived_at: now,
      deleted_at: now,
      paid_proof_url: '',
      paid_proof_file_name: '',
      updated_at: now,
    })
    .in('status', AUTHOR_WITHDRAWAL_COMPLETED_STATUSES)
    .is('deleted_at', null)
    .lt('created_at', cutoff)

  if (error) {
    console.error('ARCHIVE EXPIRED AUTHOR STORE WITHDRAWALS ERROR:', error)
  }
}

export async function getMyAuthorStorePromotion(req, res) {
  try {
    const userId = req.user?.user_id || req.user?.id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const used = await getAuthorStorePromoUsedQuantities(authorPage.id)
    const bookLimit = AUTHOR_STORE_PROMO_FREE_LIMITS.book
    const pdfLimit = AUTHOR_STORE_PROMO_FREE_LIMITS.pdf
    const bookUsed = Math.min(Number(used.book || 0), bookLimit)
    const pdfUsed = Math.min(Number(used.pdf || 0), pdfLimit)

    return res.status(200).json({
      ok: true,
      promotion: {
        title: '0% Service Fee Promotion',
        text: `🎉 0% Service Fee Promotion\nBook ${bookUsed}/${bookLimit} • PDF ${pdfUsed}/${pdfLimit}`,
        book: {
          used: bookUsed,
          limit: bookLimit,
          remaining: Math.max(0, bookLimit - bookUsed),
        },
        pdf: {
          used: pdfUsed,
          limit: pdfLimit,
          remaining: Math.max(0, pdfLimit - pdfUsed),
        },
      },
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE PROMOTION ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load Author Store promotion',
    })
  }
}

export async function getMyAuthorStoreDeliverySettings(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data, error } = await supabase
      .from('author_store_delivery_settings')
      .select('*')
      .eq('author_page_id', authorPage.id)
      .eq('user_id', userId)
      .order('sort_order', { ascending: true })

    if (error) throw error

    return res.status(200).json({
      ok: true,
      delivery_settings: mergeDeliverySettings(data || []),
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE DELIVERY SETTINGS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load delivery settings', error: error.message })
  }
}

export async function updateMyAuthorStoreDeliverySettings(req, res) {
  try {
    const userId = req.user?.user_id
    const settings = Array.isArray(req.body.delivery_settings)
      ? req.body.delivery_settings
      : Array.isArray(req.body.deliverySettings)
        ? req.body.deliverySettings
        : []

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const incomingMap = new Map(settings.map((setting) => [String(setting.company_key || setting.companyKey || '').toLowerCase(), setting]))

    const payload = DEFAULT_AUTHOR_STORE_DELIVERY_SETTINGS.map((defaultSetting) => {
      const incoming = incomingMap.get(defaultSetting.company_key) || {}
      const fee = cleanNumber(incoming.fee_usd ?? incoming.feeUsd ?? defaultSetting.fee_usd, defaultSetting.fee_usd)

      return {
        author_page_id: authorPage.id,
        user_id: userId,
        company_key: defaultSetting.company_key,
        company_name: defaultSetting.company_name,
        short_name: defaultSetting.short_name,
        fee_usd: Math.max(0, fee),
        is_active: typeof incoming.is_active === 'boolean' ? incoming.is_active : defaultSetting.is_active,
        sort_order: defaultSetting.sort_order,
        updated_at: new Date().toISOString(),
      }
    })

    const { data, error } = await supabase
      .from('author_store_delivery_settings')
      .upsert(payload, { onConflict: 'author_page_id,company_key' })
      .select('*')

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Delivery settings updated',
      delivery_settings: mergeDeliverySettings(data || []),
    })
  } catch (error) {
    console.error('UPDATE MY AUTHOR STORE DELIVERY SETTINGS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update delivery settings', error: error.message })
  }
}

function getTelegramWebhookMessage(update) {
  return update?.message || update?.channel_post || null
}

function getTelegramStartToken(text) {
  const source = String(text || '').trim()
  if (source.slice(0, 6).toLowerCase() !== '/start') return ''

  let index = 6
  if (source[index] === '@') {
    index += 1
    const wordStart = index
    while (index < source.length) {
      const code = source.charCodeAt(index)
      if (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        code === 95
      ) {
        index += 1
      } else {
        break
      }
    }
    if (index === wordStart) return ''
  }

  if (index === source.length || source[index].trim() !== '') return ''
  while (index < source.length && source[index].trim() === '') index += 1
  if (index === source.length) return ''

  const token = source.slice(index)
  if (
    token.includes('\n') ||
    token.includes('\r') ||
    token.includes('\u2028') ||
    token.includes('\u2029')
  ) return ''
  return token
}


function isTelegramGroup(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup'
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function sendTelegramMessageWithRetry(text, options = {}) {
  const delays = [1500, 3000, 5000]
  let lastError = null

  for (let index = 0; index < delays.length; index += 1) {
    await sleep(delays[index])

    try {
      return await sendAuthorStoreTelegramMessage(text, options)
    } catch (error) {
      lastError = error
      console.error('TELEGRAM SEND RETRY FAILED:', {
        attempt: index + 1,
        chat_id: options.chat_id,
        error: error.message,
      })
    }
  }

    throw lastError || new Error('Telegram send failed')
}

export async function handleAuthorStoreTelegramWebhook(req, res) {
  try {
    const update = req.body || {}
    if (update.callback_query) {
  const callbackData = String(update.callback_query?.data || '')

  if (callbackData.startsWith('author_prepare_mark:') || callbackData.startsWith('author_prepare_done:')) {
    await handleAuthorStorePrepareCallback(update.callback_query)
    return res.status(200).json({ ok: true })
  }

  await handleCallbackQuery(update.callback_query)
  return res.status(200).json({ ok: true })
}

    console.log('AUTHOR STORE TELEGRAM WEBHOOK RECEIVED:', JSON.stringify(update))

    const message = getTelegramWebhookMessage(update)
    const memberUpdate = update.my_chat_member || null

    const chat = message?.chat || memberUpdate?.chat || null
    const text = message?.text || ''
    const token = getTelegramStartToken(text)

    if (!chat) {
      console.log('TELEGRAM WEBHOOK IGNORED:', {
        reason: 'no_chat',
        update_type: Object.keys(update || {}),
      })

      return res.status(200).json({ ok: true, ignored: true, reason: 'no_chat' })
    }

    if (!isTelegramGroup(chat)) {
      console.log('TELEGRAM WEBHOOK IGNORED:', {
        reason: 'not_group',
        chat_id: chat.id,
        chat_type: chat.type,
      })

      return res.status(200).json({ ok: true, ignored: true, reason: 'not_group' })
    }

    const now = new Date().toISOString()
    let authorPage = null

    if (token) {
      const { data, error: pageError } = await supabase
        .from('author_pages')
        .select('id, page_name, page_username, telegram_chat_id')
        .eq('telegram_link_token', token)
        .gt('telegram_link_expires_at', now)
        .maybeSingle()

      if (pageError) throw pageError

      authorPage = data || null

      console.log('TELEGRAM TOKEN CHECK:', {
        has_token: true,
        found_author_page: Boolean(authorPage),
        chat_id: chat.id,
      })
    } else if (memberUpdate) {
      const newStatus = memberUpdate?.new_chat_member?.status || ''
      const oldStatus = memberUpdate?.old_chat_member?.status || ''

      console.log('TELEGRAM MEMBER UPDATE:', {
        chat_id: chat.id,
        chat_title: chat.title,
        old_status: oldStatus,
        new_status: newStatus,
      })

      if (newStatus !== 'member' && newStatus !== 'administrator') {
        return res.status(200).json({
          ok: true,
          ignored: true,
          reason: 'bot_not_added',
          status: newStatus,
        })
      }

      const { data: pendingPages, error: pendingError } = await supabase
        .from('author_pages')
        .select('id, page_name, page_username, telegram_chat_id, telegram_link_token')
        .is('telegram_chat_id', null)
        .not('telegram_link_token', 'is', null)
        .gt('telegram_link_expires_at', now)
        .order('telegram_link_expires_at', { ascending: false })
        .limit(2)

      if (pendingError) throw pendingError

      if (!pendingPages || pendingPages.length === 0) {
        console.log('TELEGRAM LINK FAILED:', {
          reason: 'no_pending_link',
          chat_id: chat.id,
          chat_title: chat.title,
        })

        return res.status(200).json({
          ok: true,
          linked: false,
          reason: 'no_pending_link',
        })
      }

      if (pendingPages.length > 1) {
        console.log('TELEGRAM LINK FAILED:', {
          reason: 'too_many_pending_links',
          chat_id: chat.id,
          chat_title: chat.title,
          count: pendingPages.length,
        })

        return res.status(200).json({
          ok: true,
          linked: false,
          reason: 'too_many_pending_links',
        })
      }

      authorPage = pendingPages[0]

      console.log('TELEGRAM PENDING LINK FOUND:', {
        author_page_id: authorPage.id,
        chat_id: chat.id,
        chat_title: chat.title,
      })
    } else {
      console.log('TELEGRAM WEBHOOK IGNORED:', {
        reason: 'missing_token_and_not_member_update',
        chat_id: chat.id,
        text,
      })

      return res.status(200).json({
        ok: true,
        ignored: true,
        reason: 'missing_token_and_not_member_update',
      })
    }

    if (!authorPage) {
      console.log('TELEGRAM LINK FAILED:', {
        reason: 'invalid_or_expired_token',
        chat_id: chat.id,
        text,
      })

      return res.status(200).json({
        ok: true,
        linked: false,
        reason: 'invalid_or_expired_token',
      })
    }

    if (authorPage.telegram_chat_id) {
      console.log('TELEGRAM LINK FAILED:', {
        reason: 'already_linked',
        author_page_id: authorPage.id,
        existing_chat_id: authorPage.telegram_chat_id,
        new_chat_id: chat.id,
      })

      return res.status(200).json({
        ok: true,
        linked: false,
        reason: 'already_linked',
      })
    }

    const { error: updateError } = await supabase
      .from('author_pages')
      .update({
        telegram_chat_id: String(chat.id),
        telegram_chat_title: chat.title || '',
        telegram_link_token: null,
        telegram_link_expires_at: null,
        telegram_linked_at: now,
        updated_at: now,
      })
      .eq('id', authorPage.id)

    if (updateError) throw updateError

    console.log('TELEGRAM GROUP LINKED:', {
      author_page_id: authorPage.id,
      chat_id: chat.id,
      chat_title: chat.title,
    })

        try {
      await sendTelegramMessageWithRetry([
        '🎉 <b>Congratulations!</b>',
        '',
        `You’ve successfully linked <b>${html(authorPage.page_name || authorPage.page_username || 'your Author Page')}</b> to this Telegram group.`,
        '',
        'Author Store order notifications will appear here.',
      ].join('\n'), {
        chat_id: String(chat.id),
      })

      console.log('TELEGRAM CONGRATULATIONS SENT:', {
        chat_id: chat.id,
        chat_title: chat.title,
      })
    } catch (sendError) {
      console.error('TELEGRAM CONGRATULATIONS SEND FAILED:', {
        chat_id: chat.id,
        chat_title: chat.title,
        error: sendError.message,
      })
    }

    return res.status(200).json({ ok: true, linked: true })
  } catch (error) {
    console.error('AUTHOR STORE TELEGRAM WEBHOOK ERROR:', error)
    return res.status(200).json({ ok: false, message: error.message || 'Telegram webhook failed' })
  }
}

export async function getMyAuthorStoreTelegramSettings(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    return res.status(200).json({
      ok: true,
      telegram_settings: publicAuthorStoreTelegramSettings(authorPage),
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE TELEGRAM SETTINGS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load Telegram settings',
    })
  }
}

export async function createMyAuthorStoreTelegramConnectLink(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    if (authorPage.telegram_chat_id) {
      return res.status(409).json({
        ok: false,
        message: 'Telegram group is already linked. Please unlink the current group before connecting a new one.',
      })
    }

    const botUsername = String(process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@+/, '').trim()

    if (!botUsername) {
      return res.status(500).json({
        ok: false,
        message: 'TELEGRAM_BOT_USERNAME is not configured',
      })
    }

    const token = await createUniqueTelegramLinkToken()
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()

    const { data, error } = await supabase
      .from('author_pages')
      .update({
        telegram_link_token: token,
        telegram_link_expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authorPage.id)
      .eq('user_id', userId)
      .select('telegram_chat_id, telegram_chat_title, telegram_linked_at')
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Telegram connect link created',
      telegram_connect: {
        connect_url: `https://t.me/${botUsername}?startgroup=${token}`,
        expires_at: expiresAt,
      },
      telegram_settings: publicAuthorStoreTelegramSettings(data || {}),
    })
  } catch (error) {
    console.error('CREATE AUTHOR STORE TELEGRAM CONNECT LINK ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to create Telegram connect link',
    })
  }
}

export async function unlinkMyAuthorStoreTelegramGroup(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data, error } = await supabase
      .from('author_pages')
      .update({
        telegram_chat_id: null,
        telegram_chat_title: null,
        telegram_link_token: null,
        telegram_link_expires_at: null,
        telegram_linked_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authorPage.id)
      .eq('user_id', userId)
      .select('telegram_chat_id, telegram_chat_title, telegram_linked_at')
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Telegram group unlinked',
      telegram_settings: publicAuthorStoreTelegramSettings(data || {}),
    })
  } catch (error) {
    console.error('UNLINK AUTHOR STORE TELEGRAM GROUP ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to unlink Telegram group',
    })
  }
}

const AUTHOR_STORE_FINANCE_PAGE_SIZE = 1000
const authorStoreWithdrawalRequestsInProgress = new Set()

function authorStoreMoneyCents(value) {
  const amount = Number(value ?? 0)
  const cents = Math.round(amount * 100)
  if (!Number.isFinite(amount) || !Number.isSafeInteger(cents)) {
    throw new Error('Invalid Author Store financial amount')
  }
  return cents
}

async function getAuthorStoreFinanceSnapshot(authorPageId, userId, includeHistory = false) {
  const { data: activation, error: activationError } = await supabase
    .from('author_store_book_hold_activation')
    .select('activated_at')
    .eq('id', 1)
    .maybeSingle()

  if (activationError) throw activationError
  const activatedAt = Date.parse(activation?.activated_at || '')
  if (!Number.isFinite(activatedAt)) {
    throw new Error('Author Store financial activation is not configured')
  }

  // Preserve committed v3 precision even if checkout/accounting flags change.
  // Legacy orders keep their established cents behavior.
  const exactLegacy = process.env.SHADOW_DEPLOYMENT_ENV === 'staging'
  let exactPlatformMills = 0n
  let exactAuthorMills = 0n
  let exactCurrentMills = 0n
  let grossSalesCents = 0
  let platformFeeCents = 0
  let authorIncomeCents = 0
  let currentIncomeCents = 0
  let paidOrderCount = 0

  for (let offset = 0; ; offset += AUTHOR_STORE_FINANCE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('author_store_orders')
      .select('id,created_at,order_status,status,product_subtotal_usd,platform_fee_usd,author_income_usd,delivery_fee_usd,seller_accounting:request_payload->seller_pdf_accounting_v3')
      .eq('author_page_id', authorPageId)
      .eq('payment_status', 'paid')
      .order('id', { ascending: true })
      .range(offset, offset + AUTHOR_STORE_FINANCE_PAGE_SIZE - 1)

    if (error) throw error
    const rows = Array.isArray(data) ? data : []
    for (const order of rows) {
      paidOrderCount += 1
      grossSalesCents += authorStoreMoneyCents(order.product_subtotal_usd)
      const state = String(order.order_status || order.status || '').toLowerCase()
      const current = Date.parse(order.created_at) >= activatedAt &&
        !['cancelled', 'canceled', 'refunded', 'rejected', 'expired'].includes(state)
      const { platformMills, earnedMills } = sellerPdfFinanceOrderMills(order, {
        exactLegacy, legacyCents: authorStoreMoneyCents,
      })
      exactPlatformMills += platformMills
      exactAuthorMills += earnedMills
      if (current) exactCurrentMills += earnedMills
    }
    if (rows.length < AUTHOR_STORE_FINANCE_PAGE_SIZE) break
  }

  let paidOutCents = 0
  let pendingBalanceCents = 0
  let currentPaidOutCents = 0
  let currentPendingCents = 0
  const withdrawals = []

  for (let offset = 0; ; offset += AUTHOR_STORE_FINANCE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('author_store_withdrawal_requests')
      .select(includeHistory ? '*' : 'id,status,amount_usd,created_at')
      .eq('author_page_id', authorPageId)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + AUTHOR_STORE_FINANCE_PAGE_SIZE - 1)

    if (error) throw error
    const rows = Array.isArray(data) ? data : []
    for (const item of rows) {
      const amountCents = authorStoreMoneyCents(item.amount_usd)
      const current = Date.parse(item.created_at) >= activatedAt
      if (item.status === 'paid') {
        paidOutCents += amountCents
        if (current) currentPaidOutCents += amountCents
      }
      if (item.status === 'in_review' || item.status === 'approved') {
        pendingBalanceCents += amountCents
        if (current) currentPendingCents += amountCents
      }
      if (includeHistory && !item.deleted_at) withdrawals.push(item)
    }
    if (rows.length < AUTHOR_STORE_FINANCE_PAGE_SIZE) break
  }

  let bookPendingBalanceCents = 0

  for (let offset = 0; ; offset += AUTHOR_STORE_FINANCE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('author_store_book_payment_holds')
      .select('id,held_amount_cents')
      .eq('author_page_id', authorPageId)
      .in('status', ['awaiting_reader', 'under_review'])
      .order('id', { ascending: true })
      .range(offset, offset + AUTHOR_STORE_FINANCE_PAGE_SIZE - 1)

    if (error) throw error
    const rows = Array.isArray(data) ? data : []
    for (const hold of rows) {
      const heldCents = Number(hold.held_amount_cents)
      if (!Number.isSafeInteger(heldCents) || heldCents <= 0) {
        throw new Error('Invalid physical book hold amount')
      }
      bookPendingBalanceCents += heldCents
      if (!Number.isSafeInteger(bookPendingBalanceCents)) {
        throw new Error('Physical book pending balance exceeds supported range')
      }
    }
    if (rows.length < AUTHOR_STORE_FINANCE_PAGE_SIZE) break
  }

  platformFeeCents = sellerPdfMillsToCents(exactPlatformMills)
  authorIncomeCents = sellerPdfMillsToCents(exactAuthorMills, { spendable: true })
  currentIncomeCents = sellerPdfMillsToCents(exactCurrentMills, { spendable: true })
  const availableBalanceCents = sellerPdfMillsToCents(exactAuthorMills - (BigInt(paidOutCents) + BigInt(pendingBalanceCents) + BigInt(bookPendingBalanceCents)) * 10n, { spendable: true })

  if (![grossSalesCents, platformFeeCents, authorIncomeCents, paidOutCents, pendingBalanceCents, currentIncomeCents, currentPaidOutCents, currentPendingCents, bookPendingBalanceCents, availableBalanceCents].every(Number.isSafeInteger)) {
    throw new Error('Author Store financial balance exceeds supported range')
  }

  return {
    availableBalanceCents,
    paidOutCents,
    pendingBalanceCents,
    bookPendingBalanceCents,
    grossSalesCents,
    platformFeeCents,
    paidOrderCount,
    withdrawals,
  }
}

export async function getMyAuthorStoreIncome(req, res) {
  try {
    const userId = req.user?.user_id
    if (!userId) return res.status(401).json({ ok: false, message: 'Unauthorized' })

    const authorPage = await getMyAuthorPage(userId)
    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const summaryOnly = String(req.query?.summary_only || '') === '1'
    const financial = await getAuthorStoreFinanceSnapshot(authorPage.id, userId, !summaryOnly)

    let paymentMethod = null
    if (!summaryOnly) {
      const { data, error } = await supabase
        .from('author_payment_methods')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      paymentMethod = data || null
    }

    return res.status(200).json({
      ok: true,
      summary: {
        available_balance: financial.availableBalanceCents / 100,
        pending_balance: financial.pendingBalanceCents / 100,
        book_pending_balance: financial.bookPendingBalanceCents / 100,
        gross_sales: financial.grossSalesCents / 100,
        platform_fee: financial.platformFeeCents / 100,
        paid_out: financial.paidOutCents / 100,
        total_orders: financial.paidOrderCount,
      },
      payment_method: paymentMethod,
      withdrawals: financial.withdrawals,
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE INCOME ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load Author Store income',
    })
  }
}


async function sendAuthorStoreWithdrawalAdminAlert(withdrawal, authorPage, paymentMethod) {
  const chatId = process.env.TELEGRAM_WITHDRAWAL_ADMIN_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID

  if (!chatId) {
    return { sent: false, reason: 'withdrawal_admin_chat_id_not_configured' }
  }

  const method = paymentMethod || withdrawal.payment_method_snapshot || {}
  const amount = Number(withdrawal.amount_usd || 0).toFixed(2)

  const paymentLines = [
    (method.method_type || method.type) ? `Type: ${html(method.method_type || method.type)}` : '',
    method.bank_name ? `Bank: ${html(method.bank_name)}` : '',
    method.account_name ? `Account name: ${html(method.account_name)}` : '',
    method.account_number ? `Account number: <code>${html(method.account_number)}</code>` : '',
    method.phone_number ? `Phone: <code>${html(method.phone_number)}</code>` : '',
  ].filter(Boolean)

  const text = [
    '💸 <b>New Author Withdrawal Request</b>',
    '',
    `<b>Author Page:</b> ${html(authorPage?.page_name || authorPage?.page_username || 'Author Page')}`,
    authorPage?.page_username ? `<b>Username:</b> @${html(authorPage.page_username)}` : '',
    `<b>Withdrawal ID:</b> <code>${html(withdrawal.id)}</code>`,
    `<b>Amount:</b> $${html(amount)}`,
    `<b>Status:</b> ${html(withdrawal.status || 'in_review')}`,
    '',
    '<b>Payment Method</b>',
    ...(paymentLines.length ? paymentLines : ['No payment method detail']),
    '',
    'Admin, please review this withdrawal request.',
  ].filter(Boolean).join('\n')

   await sendTelegramMessage(text, {
    chat_id: chatId,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: '🔎 Open Withdraw Page',
            url: 'https://admin.shadowerabook.site/withdraw',
          },
        ],
      ],
    },
  })

  return { sent: true }
}


export async function createMyAuthorStoreWithdrawal(req, res) {
  const userId = req.user?.user_id
  if (!userId) {
    return res.status(401).json({ ok: false, message: 'Unauthorized' })
  }

  const amount = Number(req.body?.amount)
  const amountCents = Math.round(amount * 100)
  if (
    !Number.isFinite(amount) ||
    !Number.isSafeInteger(amountCents) ||
    amountCents < 1000 ||
    Math.abs(amount * 100 - amountCents) > 0.000001
  ) {
    return res.status(400).json({
      ok: false,
      message: 'Withdrawal amount must be at least $10.00 with no more than two decimal places',
    })
  }

  const lockKey = String(userId)
  if (authorStoreWithdrawalRequestsInProgress.has(lockKey)) {
    return res.status(409).json({
      ok: false,
      message: 'A withdrawal request is already being processed. Please try again shortly.',
    })
  }
  authorStoreWithdrawalRequestsInProgress.add(lockKey)

  try {
    const authorPage = await getMyAuthorPage(userId)
    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    await archiveExpiredAuthorStoreWithdrawals()

    const financial = await getAuthorStoreFinanceSnapshot(authorPage.id, userId)
    if (amountCents > financial.availableBalanceCents) {
      return res.status(400).json({
        ok: false,
        message: `Available balance is only $${(financial.availableBalanceCents / 100).toFixed(2)}`,
      })
    }

    const { data: paymentMethod, error: paymentMethodError } = await supabase
      .from('author_payment_methods')
      .select('*')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (paymentMethodError) throw paymentMethodError
    if (!paymentMethod) {
      return res.status(400).json({ ok: false, message: 'Please add a payment method first' })
    }

    const { data, error } = await supabase
      .from('author_store_withdrawal_requests')
      .insert({
        author_page_id: authorPage.id,
        user_id: userId,
        payment_method_id: paymentMethod.id,
        amount_usd: amountCents / 100,
        status: 'in_review',
        payment_method_snapshot: paymentMethod,
      })
      .select('*')
      .single()

    if (error) throw error

    try {
      await notifyNewAuthorStoreWithdrawal(
  data,
  authorPage,
  financial.availableBalanceCents
)
    } catch (notifyError) {
      console.error('AUTHOR STORE WITHDRAWAL ADMIN ALERT FAILED:', {
        withdrawal_id: data.id,
        error: notifyError.message,
      })
    }

    return res.status(201).json({
      ok: true,
      message: 'Withdrawal request submitted',
      withdrawal: data,
    })
  } catch (error) {
    console.error('CREATE MY AUTHOR STORE WITHDRAWAL ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to submit withdrawal request',
    })
  } finally {
    authorStoreWithdrawalRequestsInProgress.delete(lockKey)
  }
}

export async function getAdminAuthorStoreWithdrawals(req, res) {
  try {
    const page = Math.max(Number(req.query.page || 1), 1)
    const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100)
    const status = String(req.query.status || 'in_review').trim()
    const q = String(req.query.q || '').trim().toLowerCase()
    await archiveExpiredAuthorStoreWithdrawals()

    let query = supabase
      .from('author_store_withdrawal_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1000)

  if (status === 'archived') {
  query = query.not('deleted_at', 'is', null)
} else if (status === 'all') {
  query = query.is('deleted_at', null)
} else if (['in_review', 'approved', 'rejected', 'paid', 'cancelled'].includes(status)) {
  query = query.eq('status', status).is('deleted_at', null)
} else {
  query = query.eq('status', 'in_review').is('deleted_at', null)
}

    const { data: withdrawals, error } = await query

    if (error) throw error

    const authorPageIds = [
      ...new Set((withdrawals || []).map((item) => item.author_page_id).filter(Boolean)),
    ]

    const userIds = [
      ...new Set((withdrawals || []).map((item) => item.user_id).filter(Boolean)),
    ]

    const { data: authorPages, error: authorPagesError } = authorPageIds.length
      ? await supabase
          .from('author_pages')
          .select('id, page_name, page_username, user_id')
          .in('id', authorPageIds)
      : { data: [], error: null }

    if (authorPagesError) throw authorPagesError

    const { data: users, error: usersError } = userIds.length
      ? await supabase
          .from('users')
          .select('id, name, username, email')
          .in('id', userIds)
      : { data: [], error: null }

    if (usersError) throw usersError

    const authorPageMap = new Map((authorPages || []).map((pageItem) => [String(pageItem.id), pageItem]))
    const userMap = new Map((users || []).map((user) => [String(user.id), user]))

    const mappedWithdrawals = (withdrawals || []).map((item) => {
      const authorPage = authorPageMap.get(String(item.author_page_id)) || null
      const user = userMap.get(String(item.user_id)) || null

      return {
        id: item.id,
        author_page_id: item.author_page_id,
        user_id: item.user_id,
        author_page: authorPage,
        author_user: user,
        amount_usd: Number(item.amount_usd || 0),
        status: item.status || 'in_review',
        payment_method_id: item.payment_method_id || '',
        payment_method_snapshot: item.payment_method_snapshot || null,
        admin_note: item.admin_note || '',
        reject_reason: item.reject_reason || '',
        paid_amount_usd: Number(item.paid_amount_usd || 0),
        paid_at: item.paid_at || null,
        paid_transaction_id: item.paid_transaction_id || '',
        paid_proof_url: item.paid_proof_url || '',
        paid_proof_file_name: item.paid_proof_file_name || '',
        reviewed_at: item.reviewed_at || null,
        reviewed_by: item.reviewed_by || '',
        archived_at: item.archived_at || null,
deleted_at: item.deleted_at || null,
created_at: item.created_at,
updated_at: item.updated_at,
      }
    })

    const filteredWithdrawals = q
      ? mappedWithdrawals.filter((item) => {
          const searchText = [
            item.id,
            item.status,
            item.amount_usd,
            item.author_page?.page_name,
            item.author_page?.page_username,
            item.author_user?.name,
            item.author_user?.username,
            item.author_user?.email,
            item.payment_method_snapshot?.type,
            item.payment_method_snapshot?.bank_name,
            item.payment_method_snapshot?.account_name,
            item.payment_method_snapshot?.account_number,
            item.paid_transaction_id,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()

          return searchText.includes(q)
        })
      : mappedWithdrawals

    const total = filteredWithdrawals.length
    const from = (page - 1) * limit
    const to = from + limit
    const pagedWithdrawals = filteredWithdrawals.slice(from, to)

    return res.status(200).json({
      ok: true,
      withdrawals: pagedWithdrawals,
      page,
      limit,
      total,
      shown: pagedWithdrawals.length,
      total_pages: Math.max(Math.ceil(total / limit), 1),
      has_next: to < total,
      has_prev: page > 1,
    })
  } catch (error) {
    console.error('GET ADMIN AUTHOR STORE WITHDRAWALS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to load withdrawal requests',
    })
  }
}


async function sendAuthorStoreWithdrawalStatusAlert(withdrawal, nextStatus) {
  const chatId = process.env.TELEGRAM_WITHDRAWAL_ADMIN_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID

  if (!chatId) {
    return { sent: false, reason: 'withdrawal_admin_chat_id_not_configured' }
  }

  const statusTitleMap = {
    approved: '✅ Withdrawal Approved',
    rejected: '❌ Withdrawal Rejected',
    paid: '💵 Withdrawal Paid',
    cancelled: '🚫 Withdrawal Cancelled',
  }

  const method = withdrawal.payment_method_snapshot || {}
  const amount = Number(withdrawal.amount_usd || 0).toFixed(2)

  const text = [
    statusTitleMap[nextStatus] || '💸 Withdrawal Updated',
    '',
    `<b>Withdrawal ID:</b> <code>${html(withdrawal.id)}</code>`,
    `<b>Amount:</b> $${html(amount)}`,
    `<b>Status:</b> ${html(nextStatus)}`,
    withdrawal.paid_amount_usd ? `<b>Paid amount:</b> $${html(Number(withdrawal.paid_amount_usd || 0).toFixed(2))}` : '',
    withdrawal.paid_transaction_id ? `<b>Transaction ID:</b> <code>${html(withdrawal.paid_transaction_id)}</code>` : '',
    withdrawal.paid_proof_url ? `<b>Payment proof:</b> ${html(withdrawal.paid_proof_url)}` : '',
    withdrawal.reject_reason ? `<b>Reject reason:</b> ${html(withdrawal.reject_reason)}` : '',
    withdrawal.admin_note ? `<b>Admin note:</b> ${html(withdrawal.admin_note)}` : '',
    '',
    '<b>Payment Method</b>',
    method.type ? `Type: ${html(method.type)}` : '',
    method.bank_name ? `Bank: ${html(method.bank_name)}` : '',
    method.account_name ? `Account name: ${html(method.account_name)}` : '',
    method.account_number ? `Account number: <code>${html(method.account_number)}</code>` : '',
    method.phone_number ? `Phone: <code>${html(method.phone_number)}</code>` : '',
  ].filter(Boolean).join('\n')

  await sendTelegramMessage(text, {
    chat_id: chatId,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: '🔎 Open Withdraw Page',
            url: 'https://admin.shadowerabook.site/withdraw',
          },
        ],
      ],
    },
  })

  return { sent: true }
}

export async function updateAdminAuthorStoreWithdrawalStatus(req, res) {
  try {
    const withdrawalId = req.params.withdrawalId
    const nextStatus = String(req.body.status || '').trim()
    const adminNote = cleanText(req.body.admin_note || req.body.adminNote)
    const rejectReason = cleanText(req.body.reject_reason || req.body.rejectReason)
    const paidTransactionId = cleanText(req.body.paid_transaction_id || req.body.paidTransactionId)
    const paidAmountUsd = Number(req.body.paid_amount_usd || req.body.paidAmountUsd || 0)
    const paidProofUrl = cleanText(req.body.paid_proof_url || req.body.paidProofUrl)
    const adminId = req.admin?.id || req.admin?.admin_id || req.user?.id || req.user?.user_id || ''

    const allowedStatuses = ['approved', 'rejected', 'paid', 'cancelled']

    if (!withdrawalId) {
      return res.status(400).json({ ok: false, message: 'Withdrawal ID is required' })
    }

    if (!allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({ ok: false, message: 'Invalid withdrawal status' })
    }

    if (nextStatus === 'rejected' && !rejectReason) {
      return res.status(400).json({ ok: false, message: 'Reject reason is required' })
    }

    const { data: currentWithdrawal, error: currentError } = await supabase
      .from('author_store_withdrawal_requests')
      .select('*')
      .eq('id', withdrawalId)
      .is('deleted_at', null)
      .maybeSingle()

    if (currentError) throw currentError

    if (!currentWithdrawal) {
      return res.status(404).json({ ok: false, message: 'Withdrawal request not found' })
    }

    const allowedTransitions = {
      in_review: ['approved', 'rejected', 'cancelled'],
      approved: ['rejected', 'paid', 'cancelled'],
    }

    if (!allowedTransitions[currentWithdrawal.status]?.includes(nextStatus)) {
      return res.status(409).json({
        ok: false,
        message: `Withdrawal is already ${currentWithdrawal.status}; refresh the list before taking any action`,
      })
    }

    if (currentWithdrawal.paid_transaction_id && nextStatus !== 'paid') {
      return res.status(409).json({ ok: false, message: 'The transfer is already recorded. Do not reject, cancel or reapprove this request; finish the receipt workflow.' })
    }
    if (nextStatus === 'paid') {
      if (String(req.admin?.role || '').toLowerCase() !== 'owner') {
        return res.status(403).json({ ok: false, message: 'Owner access is required to confirm Paid' })
      }
      if (!currentWithdrawal.paid_transaction_id || paidTransactionId !== currentWithdrawal.paid_transaction_id) {
        return res.status(409).json({ ok: false, message: 'Record the completed bank transfer first and use the same bank transaction reference. Do not transfer money again.' })
      }
      if (!storeReceiptPath(withdrawalId, currentWithdrawal.paid_proof_url) || paidProofUrl !== currentWithdrawal.paid_proof_url) {
        return res.status(409).json({ ok: false, message: 'Upload and save the actual receipt image for this request before confirming Paid' })
      }
      try {
        await verifySavedStoreWithdrawalReceipt(
          withdrawalId,
          currentWithdrawal.paid_proof_url,
          currentWithdrawal.paid_transaction_id
        )
      } catch (error) {
        return res.status(
          error?.statusCode === 503 ? 503 : 409
        ).json({
          ok: false,
          message: 'The saved bank receipt could not be verified. Recheck before confirming Paid. Do not transfer money again.'
        })
      }

            if (!await verifyStoreOwnerPin(req, res, withdrawalId)) return

      const pin = String(req.body?.passkey_pin || '').trim()

      if (!/^\d{6}$/.test(pin)) {
        return res.status(400).json({
          ok: false,
          code: 'PAYMENT_PASSKEY_REQUIRED',
          message: 'Enter your 6-digit Owner Passkey PIN',
        })
      }

      const verification = await verifyAdminPasskeyPin({
        admin: req.admin,
        req,
        pin,
        purpose: 'author_store_confirm_paid',
      })

      if (!verification.ok) {
        return res.status(
          Number.isInteger(verification.status)
            ? verification.status
            : 403
        ).json(verification)
      }
    }

    const now = new Date().toISOString()

    const payload = {
      status: nextStatus,
      admin_note: adminNote,
      reviewed_at: now,
      reviewed_by: adminId ? String(adminId) : '',
      updated_at: now,
    }

    if (nextStatus === 'rejected') {
      payload.reject_reason = rejectReason
    }

    if (nextStatus === 'paid') {
      const expectedAmount = Number(currentWithdrawal.amount_usd)
      if (!Number.isFinite(expectedAmount) || expectedAmount < 10 || !Number.isFinite(paidAmountUsd) || Math.abs(paidAmountUsd - expectedAmount) > 0.004) {
        return res.status(400).json({ ok: false, message: 'Paid amount must match the approved withdrawal amount exactly' })
      }
      if (!currentWithdrawal.payment_method_id) {
        return res.status(409).json({ ok: false, message: 'This withdrawal has no saved payment method' })
      }
      payload.paid_at = now
      payload.paid_amount_usd = expectedAmount
      payload.paid_transaction_id = currentWithdrawal.paid_transaction_id
      payload.paid_proof_url = currentWithdrawal.paid_proof_url
      payload.paid_proof_file_name = currentWithdrawal.paid_proof_file_name || ''
    }

    let updateQuery = supabase
      .from('author_store_withdrawal_requests')
      .update(payload)
      .eq('id', withdrawalId)
      .eq('status', currentWithdrawal.status)
      .is('deleted_at', null)
      .eq('updated_at', currentWithdrawal.updated_at)
    updateQuery = currentWithdrawal.paid_transaction_id == null
      ? updateQuery.is('paid_transaction_id', null)
      : updateQuery.eq('paid_transaction_id', currentWithdrawal.paid_transaction_id)
    const { data: updatedWithdrawal, error: updateError } = await updateQuery.select('*').maybeSingle()

    if (updateError) throw updateError
    if (!updatedWithdrawal) {
      return res.status(409).json({
        ok: false,
        message: 'Withdrawal was changed by another admin. Refresh the list and check its current status before acting again',
      })
    }

    try {
      await notifyAuthorStoreWithdrawalStatus(updatedWithdrawal)
    } catch (notifyError) {
      console.error('AUTHOR STORE WITHDRAWAL STATUS ALERT FAILED:', {
        withdrawal_id: updatedWithdrawal.id,
        status: nextStatus,
        error: notifyError.message,
      })
    }

    return res.status(200).json({
      ok: true,
      message: `Withdrawal updated to ${nextStatus}`,
      withdrawal: updatedWithdrawal,
    })
  } catch (error) {
    console.error('UPDATE ADMIN AUTHOR STORE WITHDRAWAL STATUS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to update withdrawal request',
    })
  }
}

export async function getMyAuthorStoreProducts(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const paginated = req.query.page !== undefined || req.query.limit !== undefined

    if (!paginated) {
      const { data, error } = await supabase
        .from('author_store_products')
        .select('*')
        .eq('author_page_id', authorPage.id)
        .is('pdf_removed_at', null)
        .order('created_at', { ascending: false })

      if (error) throw error

      return res.status(200).json({
        ok: true,
        products: (data || []).map(publicProduct),
      })
    }

    const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page) || 1)))
    const limit = Math.min(10, Math.max(1, Math.floor(Number(req.query.limit) || 10)))
    const type = String(req.query.type || 'all').trim().toLowerCase()
    const sort = String(req.query.sort || 'newest').trim().toLowerCase()
    const q = String(req.query.q || '').trim().slice(0, 100)

    if (!['all', 'book', 'pdf', 'active', 'draft', 'hidden'].includes(type)) {
      return res.status(400).json({ ok: false, message: 'Invalid product filter' })
    }

    if (!['newest', 'oldest', 'recently_updated', 'low_stock', 'sold_out'].includes(sort)) {
      return res.status(400).json({ ok: false, message: 'Invalid product sort' })
    }

    let query = supabase
      .from('author_store_products')
      .select('*', { count: 'exact' })
      .eq('author_page_id', authorPage.id)
      .is('pdf_removed_at', null)

    if (type === 'book' || type === 'pdf') {
      query = query.eq('product_type', type)
    } else if (type !== 'all') {
      query = query.eq('status', type)
    }

    if (sort === 'low_stock') {
      query = query.eq('product_type', 'book').gt('stock_quantity', 0).lte('stock_quantity', 5)
    } else if (sort === 'sold_out') {
      query = query.eq('product_type', 'book').lte('stock_quantity', 0)
    }

    const term = q.replace(/[(),%"\\_]/g, ' ').trim()

    if (term) {
      const clauses = [
        `title.ilike.%${term}%`,
        `category.ilike.%${term}%`,
        `status.ilike.%${term}%`,
        `product_type.ilike.%${term}%`,
      ]

      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term)) {
        clauses.push(`id.eq.${term}`)
      }

      query = query.or(clauses.join(','))
    }

    const ascending = sort === 'oldest'
    const sortColumn = sort === 'recently_updated' ? 'updated_at' : 'created_at'
    const start = (page - 1) * limit
    const { data, error, count } = await query
      .order(sortColumn, { ascending })
      .order('id', { ascending })
      .range(start, start + limit - 1)

    if (error) throw error

    const products = (data || []).map(publicProduct)
    const total = Number(count || 0)
    const totalPages = Math.max(1, Math.ceil(total / limit))

    return res.status(200).json({
      ok: true,
      products,
      pagination: {
        page,
        limit,
        total,
        total_pages: totalPages,
        has_next: start + products.length < total,
        has_prev: page > 1,
      },
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE PRODUCTS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load store products', error: error.message })
  }
}

const publicPdfSoldCache = new Map()
const PDF_SOLD_CACHE_TTL = 60 * 60 * 1000

async function attachPublicPdfSold(products, authorId) {
  const ids = products
    .filter(p => p.product_type === 'pdf')
    .map(p => p.id)
    .sort()

  if (!ids.length) return products

  const key = `${authorId}:${ids.join(',')}`
  const now = Date.now()

  try {
    let cached = publicPdfSoldCache.get(key)

    if (!cached || cached.expiresAt <= now) {
      const { data, error } = await supabase.rpc(
        'author_store_public_pdf_sold',
        { p_product_ids: ids }
      )

      if (error) throw error

      const counts = new Map()

      for (const row of data || []) {
        const count = Number(row.sold_count)

        const level = [
          1000, 500, 200, 100, 50, 10
        ].find(n => count >= n)

        if (level) counts.set(row.product_id, level)
      }

      cached = {
        counts,
        expiresAt: now + PDF_SOLD_CACHE_TTL,
      }

      if (publicPdfSoldCache.size >= 200) {
        publicPdfSoldCache.delete(
          publicPdfSoldCache.keys().next().value
        )
      }

      publicPdfSoldCache.set(key, cached)
    }

    return products.map(product => ({
      ...product,
      sold_count: cached.counts.get(product.id) || 0,
    }))
  } catch (error) {
    console.warn('PUBLIC PDF SOLD COUNT:', error.message)
    return products
  }
}

export async function getPublicAuthorStoreProducts(req, res) {
  try {
    const pageUsername = normalizePageUsername(req.params.pageUsername)

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    if (req.query.product_id !== undefined) {
      const productId = cleanText(req.query.product_id)
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
        return res.status(400).json({ ok: false, message: 'Invalid product ID' })
      }
      const { data, error } = await supabase
        .from('author_store_products')
        .select('*')
        .eq('id', productId)
        .eq('author_page_id', authorPage.id)
        .eq('status', 'active')
        .maybeSingle()
      if (error) throw error
      const includeDelivery = req.query.include_delivery_settings === '1'

const deliverySettings = includeDelivery && data
  ? await getAuthorCheckoutDeliverySettings(authorPage.id)
  : null

return res.status(200).json({
  ok: true,
  products: data ? [publicProduct(data)] : [],
  ...(deliverySettings ? {
    author_page_id: authorPage.id,
    delivery_settings: deliverySettings,
  } : {}),
})
    }

    const paginated = req.query.page !== undefined || req.query.limit !== undefined
    const pageRaw = Number(req.query.page ?? 1)
    const limitRaw = Number(req.query.limit ?? 9)

    if (paginated && (!Number.isSafeInteger(pageRaw) || pageRaw < 1 || pageRaw > 100000 || !Number.isSafeInteger(limitRaw) || limitRaw < 1 || limitRaw > 50)) {
      return res.status(400).json({ ok: false, message: 'Invalid products pagination' })
    }

    const categoryKey = paginated ? cleanText(req.query.category_key).toLowerCase() : ''
    const supportedCategories = new Set(['', 'new-books', 'pdf-books', 'pre-order', 'best-seller', 'second-hand', 'author-picks', 'sold-out'])
    if (!supportedCategories.has(categoryKey)) {
      return res.status(400).json({ ok: false, message: 'Invalid product category' })
    }

    let query = supabase
      .from('author_store_products')
      .select('*', paginated ? { count: 'exact' } : undefined)
      .eq('author_page_id', authorPage.id)
      .eq('status', 'active')

    if (categoryKey === 'new-books') {
      query = query.eq('product_type', 'book').in('category', ['New Books', 'New Release', 'Special Edition'])
    } else if (categoryKey === 'pdf-books') {
      query = query.eq('product_type', 'pdf')
    } else if (categoryKey === 'pre-order') {
      query = query.eq('product_type', 'book').eq('pre_order', true)
    } else if (categoryKey === 'best-seller') {
      query = query.eq('product_type', 'book').eq('category', 'Best Seller')
    } else if (categoryKey === 'second-hand') {
      query = query.eq('product_type', 'book').eq('book_condition', 'Second Hand')
    } else if (categoryKey === 'author-picks') {
      query = query.eq('category', 'Author Picks')
    } else if (categoryKey === 'sold-out') {
      query = query.eq('product_type', 'book')
        .or('and(stock_quantity.eq.0,pre_order.eq.false),and(stock_quantity.eq.0,pre_order.is.null),and(stock_quantity.is.null,pre_order.eq.false),and(stock_quantity.is.null,pre_order.is.null)')
    }

    query = query.order('created_at', { ascending: false })

    if (paginated) {
      query = query.order('id', { ascending: true })
      const start = (pageRaw - 1) * limitRaw
      const { data, error, count } = await query.range(start, start + limitRaw - 1)
      if (error) throw error
      const total = Number(count || 0)
      const totalPages = Math.max(1, Math.ceil(total / limitRaw))
      return res.status(200).json({
        ok: true,
        products: (data || []).map(publicProduct),
        pagination: {
          page: pageRaw,
          limit: limitRaw,
          total,
          total_pages: totalPages,
          has_next: start + (data || []).length < total,
          has_prev: pageRaw > 1,
        },
      })
    }

    const { data, error } = await query
    if (error) throw error

    let products = (data || []).map(publicProduct)

if (req.query.include_sold === '1') {
  products = await attachPublicPdfSold(
    products,
    authorPage.id
  )
}

return res.status(200).json({
  ok: true,
  products,
})
  } catch (error) {
    console.error('GET PUBLIC AUTHOR STORE PRODUCTS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load store products', error: error.message })
  }
}

export async function createMyAuthorStoreProduct(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const title = cleanText(req.body.title)
    const productTypeRaw = cleanText(req.body.product_type || req.body.productType || req.body.type || 'book').toLowerCase()
    const productType = productTypeRaw === 'pdf' ? 'pdf' : 'book'
    const statusRaw = cleanText(req.body.status || 'draft').toLowerCase()
    const status = PRODUCT_STATUSES.has(statusRaw) ? statusRaw : 'draft'
    const coverUrl = cleanText(req.body.cover_url || req.body.coverUrl)

if (!['Khmer', 'English', 'Chinese', 'Japanese', 'Korean'].includes(cleanText(req.body.novel_type ?? req.body.novelType))) {
  return res.status(400).json({ ok: false, message: 'Please select a valid Story Language.' })
}

if (!title) {
      return res.status(400).json({ ok: false, message: 'Product title is required' })
    }

    if (!PRODUCT_TYPES.has(productType)) {
      return res.status(400).json({ ok: false, message: 'Invalid product type' })
    }

    if (!coverUrl) {
      return res.status(400).json({ ok: false, message: 'Product cover is required' })
    }

    const category = cleanText(req.body.category, 'New Release') || 'New Release'


    if (isSoldOutSystemCategory(category)) {
      return res.status(400).json({
        ok: false,
        message: 'Sold out is automatic. Please choose the original category.',
      })
    }

    const bookCondition = cleanText(req.body.book_condition || req.body.bookCondition || 'New')
    const qualityPercentRaw = req.body.quality_percent ?? req.body.qualityPercent ?? null
    const qualityPercent = qualityPercentRaw === null || qualityPercentRaw === ''
      ? null
      : cleanInteger(qualityPercentRaw, null)

    if (bookCondition === 'Second Hand' && (!qualityPercent || qualityPercent < 1 || qualityPercent > 100)) {
      return res.status(400).json({ ok: false, message: 'Book quality must be between 1% and 100%.' })
    }

  const payload = {
      author_page_id: authorPage.id,
      user_id: userId,
      product_type: productType,
      title,
      author_name: cleanText(req.body.author_name ?? req.body.authorName),
      publisher: cleanText(req.body.publisher),
      novel_type: cleanText(req.body.novel_type ?? req.body.novelType),
      story_settings: cleanStorySettings(req.body.story_settings ?? req.body.storySettings),
      category,
      genre: cleanText(req.body.genre),
      description: cleanText(req.body.description),
      cover_type: cleanText(req.body.cover_type ?? req.body.coverType),
      sort_order: cleanInteger(req.body.sort_order ?? req.body.sortOrder, 0),
      best_seller: cleanBoolean(req.body.best_seller ?? req.body.bestSeller, false),
      discount: cleanBoolean(req.body.discount, false),
      original_price: cleanNumber(req.body.original_price ?? req.body.originalPrice, 0),
      sale_price: cleanNumber(req.body.sale_price ?? req.body.salePrice, 0),
      status,
      cover_url: coverUrl,
      gallery_images: cleanGalleryImages(req.body.gallery_images || req.body.galleryImages),
      stock_quantity: cleanInteger(req.body.stock_quantity ?? req.body.stockQuantity ?? req.body.stock, 0),
      paper_type: cleanText(req.body.paper_type || req.body.paperType),
      book_condition: bookCondition,
      quality_percent: bookCondition === 'Second Hand' ? qualityPercent : null,
      delivery_note: cleanText(req.body.delivery_note || req.body.deliveryNote),
      pre_order: Boolean(req.body.pre_order ?? req.body.preOrder),
      pdf_file_url: cleanText(req.body.pdf_file_url || req.body.pdfFileUrl),
      pdf_file_name: cleanText(req.body.pdf_file_name || req.body.pdfFileName),
      page_count: cleanInteger(req.body.page_count ?? req.body.pageCount, 0),
      access_rule: cleanText(req.body.access_rule || req.body.accessRule),
      updated_at: new Date().toISOString(),
    }
    const { data, error } = await supabase
      .from('author_store_products')
      .insert(payload)
      .select()
      .single()

    if (error) throw error

    return res.status(201).json({
      ok: true,
      message: 'Product created',
      product: publicProduct(data),
    })
  } catch (error) {
    console.error('CREATE MY AUTHOR STORE PRODUCT ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to create product', error: error.message })
  }
}

export async function updateMyAuthorStoreProduct(req, res) {
  try {
    const userId = req.user?.user_id
    const productId = req.params.productId

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!productId) {
      return res.status(400).json({ ok: false, message: 'Product ID is required' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const title = cleanText(req.body.title)
    const productTypeRaw = cleanText(req.body.product_type || req.body.productType || req.body.type || 'book').toLowerCase()
    const productType = productTypeRaw === 'pdf' ? 'pdf' : 'book'
    const statusRaw = cleanText(req.body.status || 'draft').toLowerCase()
    const status = PRODUCT_STATUSES.has(statusRaw) ? statusRaw : 'draft'
    const coverUrl = cleanText(req.body.cover_url || req.body.coverUrl)

if (!['Khmer', 'English', 'Chinese', 'Japanese', 'Korean'].includes(cleanText(req.body.novel_type ?? req.body.novelType))) {
  return res.status(400).json({ ok: false, message: 'Please select a valid Story Language.' })
}
    if (!title) {
      return res.status(400).json({ ok: false, message: 'Product title is required' })
    }

    if (!PRODUCT_TYPES.has(productType)) {
      return res.status(400).json({ ok: false, message: 'Invalid product type' })
    }

    if (!coverUrl) {
      return res.status(400).json({ ok: false, message: 'Product cover is required' })
    }

    const category = cleanText(req.body.category, 'New Release') || 'New Release'


    if (isSoldOutSystemCategory(category)) {
      return res.status(400).json({
        ok: false,
        message: 'Sold out is automatic. Please choose the original category.',
      })
    }

    const bookCondition = cleanText(req.body.book_condition || req.body.bookCondition || 'New')
    const qualityPercentRaw = req.body.quality_percent ?? req.body.qualityPercent ?? null
    const qualityPercent = qualityPercentRaw === null || qualityPercentRaw === ''
      ? null
      : cleanInteger(qualityPercentRaw, null)

    if (bookCondition === 'Second Hand' && (!qualityPercent || qualityPercent < 1 || qualityPercent > 100)) {
      return res.status(400).json({ ok: false, message: 'Book quality must be between 1% and 100%.' })
    }


    const payload = {
      product_type: productType,
      title,
      author_name: cleanText(req.body.author_name ?? req.body.authorName),
      publisher: cleanText(req.body.publisher),
      novel_type: cleanText(req.body.novel_type ?? req.body.novelType),
      ...(req.body.story_settings !== undefined || req.body.storySettings !== undefined
        ? { story_settings: cleanStorySettings(req.body.story_settings ?? req.body.storySettings) }
        : {}),
      category,
      genre: cleanText(req.body.genre),
      description: cleanText(req.body.description),
      cover_type: cleanText(req.body.cover_type ?? req.body.coverType),
      sort_order: cleanInteger(req.body.sort_order ?? req.body.sortOrder, 0),
      best_seller: cleanBoolean(req.body.best_seller ?? req.body.bestSeller, false),
      discount: cleanBoolean(req.body.discount, false),
      original_price: cleanNumber(req.body.original_price ?? req.body.originalPrice, 0),
      sale_price: cleanNumber(req.body.sale_price ?? req.body.salePrice, 0),
      status,
      cover_url: coverUrl,
gallery_images: cleanGalleryImages(req.body.gallery_images || req.body.galleryImages),
stock_quantity: cleanInteger(req.body.stock_quantity ?? req.body.stockQuantity ?? req.body.stock, 0),
      paper_type: cleanText(req.body.paper_type || req.body.paperType),
      book_condition: bookCondition,
      quality_percent: bookCondition === 'Second Hand' ? qualityPercent : null,
      delivery_note: cleanText(req.body.delivery_note || req.body.deliveryNote),
      pre_order: Boolean(req.body.pre_order ?? req.body.preOrder),
      pdf_file_url: cleanText(req.body.pdf_file_url || req.body.pdfFileUrl),
      pdf_file_name: cleanText(req.body.pdf_file_name || req.body.pdfFileName),
      page_count: cleanInteger(req.body.page_count ?? req.body.pageCount, 0),
      access_rule: cleanText(req.body.access_rule || req.body.accessRule),
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabase
      .from('author_store_products')
      .update(payload)
      .eq('id', productId)
      .eq('author_page_id', authorPage.id)
      .eq('user_id', userId)
      .is('pdf_removed_at', null)
      .select()
      .maybeSingle()

    if (error) throw error

    if (!data) {
      return res.status(404).json({ ok: false, message: 'Product not found' })
    }

    return res.status(200).json({
      ok: true,
      message: 'Product updated',
      product: publicProduct(data),
    })
  } catch (error) {
    console.error('UPDATE MY AUTHOR STORE PRODUCT ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update product', error: error.message })
  }
}

export async function deleteMyAuthorStoreProduct(req, res) {
  return protectedProductDeleteHandler(req, res)
}

const PAYWAY_HASH_ORDER = [
  'req_time',
  'merchant_id',
  'tran_id',
  'amount',
  'items',
  'first_name',
  'last_name',
  'email',
  'phone',
  'purchase_type',
  'payment_option',
  'callback_url',
  'return_deeplink',
  'currency',
  'custom_fields',
  'return_params',
  'payout',
  'lifetime',
  'qr_image_template',
]


const AUTHOR_STORE_PLATFORM_FEE_RATE = 0.10
const AUTHOR_STORE_PROMO_FREE_LIMITS = {
  book: 50,
  pdf: 100,
}
const AUTHOR_STORE_PROMO_COUNT_STATUSES = new Set([
  'confirmed',
  'preparing',
  'shipped',
  'completed',
])

function normalizeAuthorStoreProductType(value) {
  return String(value || 'book').toLowerCase() === 'pdf' ? 'pdf' : 'book'
}

function calculateAuthorStoreIncome(amount) {
  const gross = Number(amount || 0)
  const platformFee = Number((gross * AUTHOR_STORE_PLATFORM_FEE_RATE).toFixed(2))
  const authorIncome = Number((gross - platformFee).toFixed(2))

  return {
    platform_fee_rate: AUTHOR_STORE_PLATFORM_FEE_RATE,
    platform_fee_usd: platformFee,
    author_income_usd: authorIncome,
  }
}

function isPromoCountableAuthorStoreOrder(order) {
  const status = String(order?.order_status || order?.status || '').toLowerCase()

  return AUTHOR_STORE_PROMO_COUNT_STATUSES.has(status)
}

async function getAuthorStorePromoUsedQuantities(authorPageId, options = {}) {
  const used = { book: 0, pdf: 0 }
  const excludeOrderId = options.excludeOrderId ? String(options.excludeOrderId) : ''

  if (!authorPageId) return used

  const { data, error } = await supabase
    .from('author_store_orders')
    .select('id, status, order_status, payment_status, expires_at, items:author_store_order_items(product_type, quantity)')
    .eq('author_page_id', authorPageId)
    .limit(10000)

  if (error) throw error

  ;(data || []).forEach((order) => {
    if (excludeOrderId && String(order.id) === excludeOrderId) return
    if (!isPromoCountableAuthorStoreOrder(order)) return

    ;(order.items || []).forEach((item) => {
      const type = normalizeAuthorStoreProductType(item.product_type)
      used[type] += Math.max(1, Number(item.quantity || 1))
    })
  })

  return used
}

function applyAuthorStorePromoIncome(orderItems, usedQuantities) {
  const runningUsed = {
    book: Number(usedQuantities?.book || 0),
    pdf: Number(usedQuantities?.pdf || 0),
  }

  return orderItems.map((item) => {
    const type = normalizeAuthorStoreProductType(item.product_type)
    const quantity = Math.max(1, Number(item.quantity || 1))
    const unitPrice = Number(item.unit_price_usd || item.unit_price || 0)
    const totalUsd = Number((unitPrice * quantity).toFixed(2))
    const freeLimit = Number(AUTHOR_STORE_PROMO_FREE_LIMITS[type] || 0)
    const freeRemaining = Math.max(0, freeLimit - runningUsed[type])
    const freeQuantity = Math.min(quantity, freeRemaining)
    const paidQuantity = Math.max(0, quantity - freeQuantity)
    const feeBaseUsd = Number((unitPrice * paidQuantity).toFixed(2))
    const income = calculateAuthorStoreIncome(feeBaseUsd)

    runningUsed[type] += quantity

    return {
      ...item,
      product_type: type,
      quantity,
      unit_price_usd: unitPrice,
      total_usd: totalUsd,
      platform_fee_rate: AUTHOR_STORE_PLATFORM_FEE_RATE,
      platform_fee_usd: income.platform_fee_usd,
      author_income_usd: Number((totalUsd - income.platform_fee_usd).toFixed(2)),
    }
  })
}

function sumAuthorStoreIncomeItems(orderItems) {
  const subtotal = Number(orderItems.reduce((sum, item) => sum + Number(item.total_usd || item.total_price || 0), 0).toFixed(2))
  const platformFee = Number(orderItems.reduce((sum, item) => sum + Number(item.platform_fee_usd || 0), 0).toFixed(2))

  return {
    platform_fee_rate: AUTHOR_STORE_PLATFORM_FEE_RATE,
    platform_fee_usd: platformFee,
    author_income_usd: Number((subtotal - platformFee).toFixed(2)),
  }
}

async function recalculateAuthorStoreConfirmedOrderIncome(order) {
  const items = Array.isArray(order?.items) ? order.items : []

  if (!order?.id || !order?.author_page_id || !items.length) return order
  // Do not recompute an already committed seller allocation using today's
  // fee promotion; the canonical paid transaction owns these exact amounts.
  if (order.request_payload?.seller_pdf_accounting_v3?.version === 3) return order

  const promoUsedQuantities = await getAuthorStorePromoUsedQuantities(order.author_page_id, {
    excludeOrderId: order.id,
  })

  const promoItems = applyAuthorStorePromoIncome(
    items.map((item) => ({
      ...item,
      title: item.product_title || item.title || '',
      unit_price_usd: Number(item.unit_price_usd || item.unit_price || 0),
      total_usd: Number(item.total_usd || item.total_price || 0),
    })),
    promoUsedQuantities
  ).map((item) => ({
    ...item,
    unit_price: item.unit_price_usd,
    total_price: item.total_usd,
  }))

  const subtotal = Number(promoItems.reduce((sum, item) => sum + Number(item.total_price || 0), 0).toFixed(2))
  const income = sumAuthorStoreIncomeItems(promoItems)

  for (const item of promoItems) {
    if (!item.id) continue

    const { error } = await supabase
      .from('author_store_order_items')
      .update({
        product_type: item.product_type,
        quantity: item.quantity,
        unit_price: item.unit_price,
        total_price: item.total_price,
        platform_fee_rate: item.platform_fee_rate,
        platform_fee_usd: item.platform_fee_usd,
        author_income_usd: item.author_income_usd,
      })
      .eq('id', item.id)

    if (error) throw error
  }

  const { data, error } = await supabase
    .from('author_store_orders')
    .update({
      subtotal,
      subtotal_usd: subtotal,
      product_subtotal_usd: subtotal,
      platform_fee_rate: income.platform_fee_rate,
      platform_fee_usd: income.platform_fee_usd,
      author_income_usd: income.author_income_usd,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .select('*, items:author_store_order_items(*)')
    .single()

  if (error) throw error

  return data
}

const AUTHOR_STORE_ADMIN_STATUSES = ['under_review', 'confirmed', 'preparing', 'shipped', 'completed', 'cancelled', 'rejected', 'amount_mismatch']

function getUserId(req) {
  return req.user?.user_id || req.user?.id || null
}

function formatUsd(value) {
  return Number(value || 0).toFixed(2)
}

function getUtcReqTime() {
  const date = new Date()
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hour = String(date.getUTCHours()).padStart(2, '0')
  const minute = String(date.getUTCMinutes()).padStart(2, '0')
  const second = String(date.getUTCSeconds()).padStart(2, '0')

  return `${year}${month}${day}${hour}${minute}${second}`
}

function base64(value) {
  return Buffer.from(String(value || ''), 'utf8').toString('base64')
}

function createAuthorStorePaymentOrderId() {
  const time = Date.now().toString(36).toUpperCase()
  const random = crypto.randomBytes(4).toString('hex').toUpperCase()
  return `A${time}${random}`.slice(0, 20)
}

function getPayWayQrUrl() {
  const directUrl = process.env.ABA_PAYWAY_QR_URL || ''
  if (directUrl) return directUrl

  const mode = String(process.env.ABA_PAYWAY_MODE || 'sandbox').toLowerCase()

  if (mode === 'production' || mode === 'live') {
    return process.env.ABA_PAYWAY_PRODUCTION_QR_URL || 'https://checkout.payway.com.kh/api/payment-gateway/v1/payments/generate-qr'
  }

  return process.env.ABA_PAYWAY_SANDBOX_QR_URL || 'https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/generate-qr'
}

function createPayWayHash(payload) {
  const apiKey = process.env.ABA_PAYWAY_API_KEY || ''
  if (!apiKey) return ''

  const raw = PAYWAY_HASH_ORDER.map((field) => payload[field] ?? '').join('')
  return crypto.createHmac('sha512', apiKey).update(raw).digest('base64')
}

function parseReturnParams(value) {
  if (!value) return {}

  try {
    return JSON.parse(String(value))
  } catch {}

  try {
    return JSON.parse(Buffer.from(String(value), 'base64').toString('utf8'))
  } catch {}

  return {}
}

function getCallbackOrderId(body) {
  const returnParams = parseReturnParams(body.return_params)
  return String(body.merchant_ref || body.tran_id || body.transaction_id || returnParams.order_id || '').trim()
}

function isApprovedCallback(body) {
  const status = String(body.status ?? body?.status?.code ?? '').trim().toLowerCase()
  const paymentStatus = String(body.payment_status || '').trim().toLowerCase()
  const paymentStatusCode = String(body.payment_status_code ?? '').trim().toLowerCase()

  return status === '0' || status === '00' || paymentStatusCode === '0' || paymentStatusCode === '00' || paymentStatus === 'approved'
}

function callbackAmountMatches(order, body) {
  const callbackAmount = body.payment_amount ?? body.original_amount ?? body.amount
  const callbackCurrency = body.payment_currency || body.original_currency || body.currency

  if (callbackAmount === undefined || callbackAmount === null || callbackAmount === '') return true
  if (callbackCurrency && String(callbackCurrency).toUpperCase() !== String(order.currency || 'USD').toUpperCase()) return false

  return Number(callbackAmount).toFixed(2) === Number(order.total_usd).toFixed(2)
}

function extractQrResponse(data) {
  const source = data?.data || data || {}

  return {
    qr_string: source.qrString || source.qr_string || source.khqr || source.qr || '',
    qr_image: source.qrImage || source.qr_image || '',
    deeplink: source.abapay_deeplink || source.deeplink || '',
    checkout_url: source.checkout_url || source.payment_url || source.url || '',
    aba_transaction_id: source.transaction_id || source.tran_id || '',
    raw: data || {},
  }
}

function publicAuthorPaymentOrder(order) {
  return {
    id: order.id,
    author_page_id: order.author_page_id,
    buyer_id: order.buyer_id,
    order_id: order.order_id,
    order_number: order.order_number || order.order_id,
    aba_transaction_id: order.aba_transaction_id || '',
    payment_method: order.request_payload?.payment_method || 'aba_payway',
    binance_purchase_id: order.request_payload?.binance_purchase_id || null,
    items: order.items || [],
    checkout_attribution: order.request_payload?.checkout_attribution || null,
    buyer_profile: order.buyer_profile || {},
    delivery_company: order.delivery_company || {},
   subtotal_usd: Number(order.subtotal_usd || order.subtotal || 0),
delivery_fee_usd: Number(order.delivery_fee_usd || order.delivery_fee || 0),
total_usd: Number(order.total_usd || order.total_amount || 0),
product_subtotal_usd: Number(order.product_subtotal_usd || order.subtotal_usd || order.subtotal || 0),
platform_fee_rate: Number(order.platform_fee_rate || 0.10),
platform_fee_usd: Number(order.platform_fee_usd || 0),
author_income_usd: Number(order.author_income_usd || 0),
currency: order.currency || 'USD',
    qr_string: order.qr_string || '',
    qr_image: order.qr_image || '',
    checkout_url: order.checkout_url || '',
    deeplink: order.deeplink || '',
    status: order.status || order.order_status || 'waiting_payment',
    payment_status: order.payment_status || 'pending',
    order_status: order.order_status || order.status || 'waiting_payment',
    admin_note: order.admin_note || '',
    created_at: order.created_at,
    expires_at: order.expires_at,
    paid_at: order.paid_at,
    updated_at: order.updated_at,
    pdf_unlock_status: order.pdf_unlock_status || 'pending',
pdf_unlocked_at: order.pdf_unlocked_at || null,
pdf_unlock_count: Number(order.pdf_unlock_count || 0),
telegram_status: order.telegram_status || 'pending',
telegram_sent_at: order.telegram_sent_at || null,
telegram_error: order.telegram_error || '',
  }
}

async function getUserProfile(userId) {
  const { data, error } = await supabase
    .from('users')
    .select('id, name, email, username')
    .eq('id', userId)
    .maybeSingle()

  if (error) throw error
  return data || null
}

async function getBuyerProfileForAuthorStore(userId) {
  const { data, error } = await supabase
    .from('shadow_mall_buyer_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  return data || null
}

function buildAuthorStorePayWayPayload({ orderId, amount, user, phone, payItems }) {
  const callbackUrl =
    process.env.ABA_PAYWAY_AUTHOR_STORE_CALLBACK_URL ||
    'https://shadow-backend-kucw.onrender.com/api/author-store/orders/callback'

  const returnParams = JSON.stringify({ order_id: orderId, type: 'author_store_order' })
  const configuredLifetime = Number(process.env.ABA_PAYWAY_LIFETIME)
  const lifetime = Number.isFinite(configuredLifetime) &&
  configuredLifetime >= 3 &&
  configuredLifetime <= 30
    ? Math.floor(configuredLifetime)
    : 15

  const payload = {
    req_time: getUtcReqTime(),
    merchant_id: process.env.ABA_PAYWAY_MERCHANT_ID || '',
    tran_id: orderId,
    amount,
    items: base64(JSON.stringify(payItems)),
    first_name: String(user?.name || 'Shadow').slice(0, 50),
    last_name: 'Author',
    email: String(user?.email || 'support@shadowerabook.site'),
    phone: String(phone || process.env.ABA_PAYWAY_DEFAULT_PHONE || '012345678'),
    purchase_type: 'purchase',
    payment_option: process.env.ABA_PAYWAY_PAYMENT_OPTION || 'abapay_khqr',
    callback_url: base64(callbackUrl),
    currency: process.env.ABA_PAYWAY_CURRENCY || 'USD',
    return_params: returnParams,
    lifetime,
    qr_image_template: process.env.ABA_PAYWAY_QR_TEMPLATE || 'template3_color',
  }

  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

async function callPayWayGenerateQr(payload) {
  const qrUrl = getPayWayQrUrl()
  const hash = createPayWayHash(payload)

  if (!payload.merchant_id || !process.env.ABA_PAYWAY_API_KEY) {
  const error = new Error('ABA PayWay credentials are not configured')
  error.statusCode = 503
  error.code = 'ABA_PAYWAY_NOT_CONFIGURED'
  throw error
}

  const response = await fetch(qrUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...payload, hash }),
  signal: AbortSignal.timeout(10000),
})
  const text = await response.text()
  let data = {}

  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  if (!response.ok) {
    throw new Error(data.message || data.error || 'ABA PayWay QR generation failed')
  }

  const payment = extractQrResponse(data)

const qrImage = String(payment.qr_image || '').trim()
const checkoutUrl = String(payment.checkout_url || '').trim()
const deeplink = String(payment.deeplink || '').trim()

const hasQrImage =
  /^data:image\/png;base64,/i.test(qrImage) ||
  /^https:\/\//i.test(qrImage) ||
  /^[A-Za-z0-9+/=\s]+$/.test(qrImage)

const hasPaymentLink =
  /^https:\/\//i.test(checkoutUrl) ||
  /^https:\/\//i.test(deeplink) ||
  /^abamobilebank:\/\//i.test(deeplink)

if (!hasQrImage && !hasPaymentLink) {
  const error = new Error('ABA PayWay returned no usable payment QR or link')
  error.statusCode = 503
  error.code = 'ABA_PAYWAY_QR_UNAVAILABLE'
  throw error
}

return {
  configured: true,
  ...payment,
}
}

async function verifyAuthorStorePayWayPayment(order) {
  const merchantId = String(process.env.ABA_PAYWAY_MERCHANT_ID || '').trim()
  const apiKey = String(process.env.ABA_PAYWAY_API_KEY || '').trim()
  const transactionId = String(order?.order_id || '').trim()
  if (!merchantId || !apiKey || !transactionId) throw new Error('ABA PayWay verification is not configured')

  const reqTime = getUtcReqTime()
  const hash = crypto.createHmac('sha512', apiKey)
    .update(`${reqTime}${merchantId}${transactionId}`)
    .digest('base64')
  const qrUrl = getPayWayQrUrl()
  const checkUrl = process.env.ABA_PAYWAY_CHECK_TRANSACTION_URL || qrUrl.replace(/\/generate-qr(?:\?.*)?$/, '/check-transaction-2')
  if (!/^https:\/\//i.test(checkUrl) || checkUrl === qrUrl) throw new Error('ABA PayWay verification endpoint is invalid')

  const response = await fetch(checkUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ req_time: reqTime, merchant_id: merchantId, tran_id: transactionId, hash }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`ABA PayWay verification failed: ${response.status}`)
  const result = await response.json()
  const details = result?.data
  const apiStatus = String(result?.status?.code ?? '').trim()
  if (!['0', '00'].includes(apiStatus) || !details || Array.isArray(details)) return false

  const confirmedTransactionId = String(result.status.tran_id || details.tran_id || details.transaction_id || '').trim()
  if (confirmedTransactionId && confirmedTransactionId !== transactionId) return false
  if (String(details.payment_status || '').toUpperCase() !== 'APPROVED') return false
  if (Number(details.payment_status_code) !== 0) return false

  const originalAmount = details.original_amount ?? details.total_amount ?? details.payment_amount
  const originalCurrency = details.original_currency || details.payment_currency || ''
  if (originalAmount === null || originalAmount === undefined || originalAmount === '') return false
  if (String(originalCurrency).toUpperCase() !== String(order.currency || 'USD').toUpperCase()) return false
  return Number.isFinite(Number(originalAmount)) && Number(originalAmount).toFixed(2) === Number(order.total_usd).toFixed(2)
}

export function buildAuthorStoreAttributionReportLines(order, productType = '') {
  const attribution = order?.request_payload?.checkout_attribution
  if (!attribution || !Array.isArray(attribution.items)) {
    return ['📍 Source: <b>Not recorded (older order)</b>']
  }

  
  const sourceLabels = {
    author_store: 'Author Page Store',
    discover_promotion: 'Discover — Book & PDF Promotion',
    mixed: 'Multiple Purchase Sources',
  }
  const purchaseSourceLabels = {
    stories: 'Stories Page — Book & PDF Promotion',
    manga: 'Manga Page — Book & PDF Promotion',
    discover: 'Discover — Book & PDF Promotion',
    author_store: 'Author Page Store',
    mixed: 'Multiple Purchase Sources',
  }
  const sourceLabel = purchaseSourceLabels[attribution.purchase_source]
    || sourceLabels[attribution.source]
    || 'Not recorded'
  const lines = [`📍 Source: <b>${html(sourceLabel)}</b>`]

  const matchingItems = attribution.items.filter((item) => !productType || item.product_type === productType)

  for (const item of matchingItems.slice(0, 8)) {
    if (item.source !== 'discover_promotion') continue
    const original = Number(item.original_price_usd)
    const author = Number(item.author_price_usd)
    const paid = Number(item.unit_price_usd)
    if (!Number.isFinite(original) || !Number.isFinite(author) || !Number.isFinite(paid) || original <= 0) continue
    const discount = Math.max(0, original - paid)
    const percent = Number.isFinite(Number(item.discount_percent))
      ? Number(item.discount_percent)
      : Math.round(discount * 100 / original)
    const discountSource = item.discount_source === 'admin'
      ? 'Discover Admin Promotion'
      : item.discount_source === 'author' ? 'Author Discount' : 'Promotion'
    lines.push(`🏷️ Promotion: <b>${html(item.title || item.product_id)}</b>`)
    lines.push(`📍 Promotion Page: <b>${html(purchaseSourceLabels[item.purchase_source] || purchaseSourceLabels.discover)}</b>`)
    lines.push(`💰 Original: <b>${html(moneyFormatAttribution(original))}</b>`)
    if (Math.abs(original - author) >= 0.005) {
      lines.push(`🏪 Author Store Price: <b>${html(moneyFormatAttribution(author))}</b>`)
    }
    lines.push(`🏷️ Discount: <b>${html(percent)}% (${html(moneyFormatAttribution(discount))})</b> — ${html(discountSource)}`)
    lines.push(`💵 Paid: <b>${html(moneyFormatAttribution(paid))}</b> each`)
  }
  return lines
}

function moneyFormatAttribution(value) {
  return `$${Number(value || 0).toFixed(2)}`
}

function createAuthorCartSignature(orderItems, deliveryCompany, authorPageId) {
  const items = [...orderItems]
    .map((item) => ({
      product_id: String(item.product_id),
      quantity: Number(item.quantity || 1),
    }))
    .sort((a, b) => String(a.product_id).localeCompare(String(b.product_id)))

  const payload = {
    author_page_id: authorPageId,
    items,
    delivery_company_key: deliveryCompany?.key || deliveryCompany?.shortName || deliveryCompany?.name || '',
delivery_company_snapshot: deliveryCompany ? {
  name: deliveryCompany.name,
  short_name: deliveryCompany.shortName,
  fee_usd: deliveryCompany.fee,
  logo_url: deliveryCompany.logo || '',
} : null,
  }

  const discoverItems = orderItems.filter((item) => item.discover_promotion_snapshot)
  if (discoverItems.length) {
    payload.discover_promotion_items = discoverItems.map((item) => ({
      product_id: String(item.product_id),
      price_usd: Number(item.unit_price_usd).toFixed(2),
      rotation_key: String(item.discover_promotion_snapshot.rotation_key),
    })).sort((left, right) => left.product_id.localeCompare(right.product_id))
  }

  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

async function buildAuthorStoreOrderItems(cartItems) {
  const cleanItems = Array.isArray(cartItems)
    ? cartItems
        .map((item) => ({
          product_id: String(item.id || item.product_id || item.productId || '').trim(),
          quantity: Math.max(1, Math.min(Number(item.quantity || 1), 99)),
        }))
        .filter((item) => item.product_id)
    : []

  if (!cleanItems.length) {
    throw new Error('Cart is empty')
  }

  const ids = cleanItems.map((item) => item.product_id)

  const { data: products, error } = await supabase
    .from('author_store_products')
    .select('id, author_page_id, user_id, product_type, title, cover_url, sale_price, original_price, status, stock_quantity, pre_order')
    .in('id', ids)

  if (error) throw error

  const productMap = new Map((products || []).map((product) => [String(product.id), product]))
  let authorPageId = null

  const orderItems = cleanItems.map((item) => {
    const product = productMap.get(String(item.product_id))

    if (!product || product.status !== 'active') {
      throw new Error('Some books are no longer available')
    }

    if (!authorPageId) authorPageId = product.author_page_id

    if (String(product.author_page_id) !== String(authorPageId)) {
      throw new Error('Please checkout one author store at a time')
    }

    const productType = String(product.product_type || 'book').toLowerCase()
    const quantityAvailable = Number(product.stock_quantity || 0)

    if (productType === 'book' && !product.pre_order && quantityAvailable <= 0) {
      throw new Error(`${product.title} is sold out`)
    }

    if (productType === 'book' && !product.pre_order && item.quantity > quantityAvailable) {
      throw new Error(`${product.title} has only ${quantityAvailable} in stock`)
    }

    const unitPrice = Number(product.sale_price || product.original_price || 0)
const itemTotal = Number((unitPrice * item.quantity).toFixed(2))
const itemIncome = calculateAuthorStoreIncome(itemTotal)

return {
  product_id: product.id,
  author_page_id: product.author_page_id,
  seller_user_id: product.user_id,
  title: product.title,
  product_title: product.title,
  product_type: product.product_type || 'book',
  cover_url: product.cover_url || '',
  quantity: item.quantity,
  // Only canonical product values; cart input cannot supply these fields.
  ...(productType === 'pdf' ? {
    seller_original_price_usd: product.original_price ?? null,
    seller_author_price_usd: unitPrice,
  } : {}),
  unit_price_usd: unitPrice,
  total_usd: itemTotal,
  platform_fee_rate: itemIncome.platform_fee_rate,
  platform_fee_usd: itemIncome.platform_fee_usd,
  author_income_usd: itemIncome.author_income_usd,
}
  })

  return {
    authorPageId,
    orderItems,
  }
}

export async function deductAuthorStoreOrderStock(order) {
  const items = Array.isArray(order?.items) ? order.items : []

  for (const item of items) {
    const productId = item.product_id
    const quantity = Math.max(1, Number(item.quantity || 1))

    if (!productId || !quantity) continue

    const { data: product, error: productError } = await supabase
      .from('author_store_products')
      .select('id, stock_quantity, pre_order')
      .eq('id', productId)
      .maybeSingle()

    if (productError) throw productError
    if (!product) continue
    if (product.pre_order) continue

    const currentQuantity = Math.max(0, Number(product.stock_quantity || 0))
    const nextQuantity = Math.max(0, currentQuantity - quantity)

    const payload = {
      stock_quantity: nextQuantity,
      updated_at: new Date().toISOString(),
    }

 

    const { error: updateError } = await supabase
      .from('author_store_products')
      .update(payload)
      .eq('id', productId)

    if (updateError) throw updateError
  }
}

export async function unlockAuthorStorePdfDownloads(order) {
  const items = Array.isArray(order?.items) ? order.items : []
  const pdfItems = items.filter((item) => {
    const type = String(item.product_type || item.type || '').toLowerCase()
    return type === 'pdf'
  })

  if (!order?.buyer_id || !pdfItems.length) return []

  const productIds = pdfItems
    .map((item) => item.product_id)
    .filter(Boolean)

  if (!productIds.length) return []

  const { data: products, error: productsError } = await supabase
    .from('author_store_products')
    .select('id, author_page_id, title, cover_url, pdf_file_url, pdf_storage_key, pdf_file_name, access_rule')
    .in('id', productIds)

  if (productsError) throw productsError

  const productMap = new Map((products || []).map((product) => [String(product.id), product]))

  const payload = pdfItems
    .map((item) => {
      const product = productMap.get(String(item.product_id))
      if (!product?.pdf_file_url && !product?.pdf_storage_key) return null

      return {
        buyer_id: order.buyer_id,
        author_page_id: product.author_page_id || item.author_page_id || order.author_page_id || null,
        product_id: product.id,
        order_id: order.id,
        order_number: order.order_id || order.order_number || '',
        title: product.title || item.title || item.product_title || '',
        cover_url: product.cover_url || item.cover_url || '',
        pdf_file_url: product.pdf_file_url || '',
        pdf_file_name: product.pdf_file_name || `${product.title || 'download'}.pdf`,
        access_rule: product.access_rule || 'download',
      }
    })
    .filter(Boolean)

  if (!payload.length) return []

  const { data, error } = await supabase
    .from('author_store_reader_downloads')
    .upsert(payload, { onConflict: 'buyer_id,product_id' })
    .select('*')

  if (error) throw error

  return data || []
}

function getAuthorStoreOrderPublicId(order) {
  return String(order?.order_id || order?.order_number || order?.id || '').trim()
}

function authorStoreBookOrderKeyboard(order) {
  const orderId = getAuthorStoreOrderPublicId(order)
  const preparing = String(order?.author_prepare_status || '').toLowerCase() === 'preparing'

  return {
    inline_keyboard: [
      [
        {
          text: preparing ? '✅ Preparing ✓' : '📦 Mark Preparing',
          callback_data: preparing ? `author_prepare_done:${orderId}` : `author_prepare_mark:${orderId}`,
        },
      ],
    ],
  }
}

async function buildAuthorStoreBookOrderTelegramMessage(order, authorPage) {
  const items = Array.isArray(order?.items) ? order.items : []
  const bookItems = items.filter((item) => String(item.product_type || item.type || '').toLowerCase() === 'book')
  const buyerProfile = order.buyer_profile || {}
  const delivery = order.delivery_company || {}
  const buyerName = cleanText(buyerProfile.name || buyerProfile.buyer_name || order.buyer_name || 'Reader')
  const buyerPhone = cleanText(buyerProfile.phone_number || buyerProfile.buyer_phone || order.buyer_phone)
  const buyerTelegram = cleanText(buyerProfile.telegram_username || buyerProfile.telegram || order.buyer_telegram)
  const buyerFacebook = cleanText(buyerProfile.facebook_link || buyerProfile.facebook_url || order.buyer_facebook)
  const buyerAddress = cleanText(buyerProfile.delivery_address || order.delivery_address)
  const deliveryName = cleanText(delivery.shortName || delivery.short_name || delivery.name || delivery.company_name)
  const trxId = cleanText(order.aba_transaction_id || order.trx_id)
  const pageName = cleanText(authorPage.page_name || authorPage.page_username || 'Author Page')
  const pageUsername = cleanText(authorPage.page_username)
  const preparing = String(order.author_prepare_status || '').toLowerCase() === 'preparing'

  const bookLines = bookItems.map((item) => {
    const title = cleanText(item.product_title || item.title || 'Book')
    const quantity = Number(item.quantity || 1)
    return `- ${html(title)} x${html(quantity)}`
  })

  return [
    preparing ? '✅ <b>AUTHOR STORE ORDER PREPARING</b>' : '✍️ <b>AUTHOR STORE ORDER APPROVED</b>',
    '',
    `📄 Page: <b>${html(pageName)}</b>`,
    pageUsername ? `🔗 Username: @${html(pageUsername)}` : '',
    ...buildAuthorStoreAttributionReportLines(order),
    '',
    `📦 Order ID: <code>${html(getAuthorStoreOrderPublicId(order))}</code>`,
    `💵 Amount: <b>$${html(formatUsd(order.total_usd || order.total_amount))}</b>`,
    trxId ? `🧾 Trx ID: <code>${html(trxId)}</code>` : '',
    '',
    `👤 Buyer: <b>${html(buyerName)}</b>`,
...await orderPaymentReportIdentityLines(supabase, order),
    buyerPhone ? `📞 Phone: <code>${html(buyerPhone)}</code>` : '',
    buyerTelegram ? `💬 Telegram: ${html(buyerTelegram)}` : '',
    buyerFacebook ? `🔗 Facebook: ${html(buyerFacebook)}` : '',
    buyerAddress ? `📍 Address: ${html(buyerAddress)}` : '',
    deliveryName ? `🚚 Delivery: <b>${html(deliveryName)}</b>` : '',
    '',
    '<b>Books:</b>',
    ...bookLines,
    '',
    '<b>Payment:</b>',
    `Product subtotal: $${html(formatUsd(order.product_subtotal_usd || order.subtotal_usd))}`,
    Number(order.delivery_fee_usd || 0) > 0 ? `Delivery fee: $${html(formatUsd(order.delivery_fee_usd))}` : '',
    `Total paid: $${html(formatUsd(order.total_usd || order.total_amount))}`,
    `Author income: $${html(formatUsd(order.author_income_usd))}`,
    '',
    preparing ? 'This order has been marked as preparing.' : 'Please prepare this book order for delivery.',
  ].filter(Boolean).join('\n')
}


async function markAuthorStoreOrderPreparingFromTelegram(orderId, chatId) {
  const { data: order, error: orderError } = await supabase
    .from('author_store_orders')
    .select('*, items:author_store_order_items(*)')
    .or(`id.eq.${orderId},order_id.eq.${orderId},order_number.eq.${orderId}`)
    .maybeSingle()

  if (orderError) throw orderError
  if (!order) throw new Error('Order not found')

  const { data: authorPage, error: authorPageError } = await supabase
    .from('author_pages')
    .select('id, page_name, page_username, telegram_chat_id')
    .eq('id', order.author_page_id)
    .maybeSingle()

  if (authorPageError) throw authorPageError
  if (!authorPage) throw new Error('Author page not found')

  if (String(authorPage.telegram_chat_id || '') !== String(chatId || '')) {
    throw new Error('This Telegram group is not linked to this author page')
  }

  const status = String(order.order_status || order.status || '').toLowerCase()
  const paymentStatus = String(order.payment_status || '').toLowerCase()
  const approved =
    paymentStatus === 'paid' ||
    status === 'confirmed' ||
    status === 'preparing' ||
    status === 'shipped' ||
    status === 'completed'

  if (!approved) {
    throw new Error('Only approved orders can be marked preparing')
  }

  const { data: updatedOrder, error: updateError } = await supabase
    .from('author_store_orders')
    .update({
      author_prepare_status: 'preparing',
      author_prepared_at: new Date().toISOString(),
      author_prepared_source: 'telegram',
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .select('*, items:author_store_order_items(*)')
    .single()

  if (updateError) throw updateError

  return { order: updatedOrder, authorPage }
}

async function handleAuthorStorePrepareCallback(callbackQuery) {
  const data = String(callbackQuery?.data || '')
  const [action, orderId] = data.split(':')
  const chatId = callbackQuery?.message?.chat?.id
  const messageId = callbackQuery?.message?.message_id

  if (action === 'author_prepare_done') {
    await answerAuthorStoreCallbackQuery(callbackQuery.id, 'Already marked preparing.', false)
    return
  }

  if (!orderId || action !== 'author_prepare_mark') {
    await answerAuthorStoreCallbackQuery(callbackQuery.id, 'Invalid order action.', true)
    return
  }

  const result = await markAuthorStoreOrderPreparingFromTelegram(orderId, chatId)

  await answerAuthorStoreCallbackQuery(callbackQuery.id, 'Marked preparing.', false)

  if (chatId && messageId) {
    await editAuthorStoreTelegramMessage(
      chatId,
      messageId,
      await buildAuthorStoreBookOrderTelegramMessage(result.order, result.authorPage),
      {
        reply_markup: authorStoreBookOrderKeyboard(result.order),
      }
    )
  }
}

export async function sendAuthorStoreBookOrderTelegram(order) {
  const items = Array.isArray(order?.items) ? order.items : []
  const bookItems = items.filter((item) => {
    const type = String(item.product_type || item.type || '').toLowerCase()
    return type === 'book'
  })

  if (!bookItems.length) {
    return { sent: false, reason: 'no_book_items' }
  }

  const { data: authorPage, error: authorPageError } = await supabase
    .from('author_pages')
    .select('id, page_name, page_username, telegram_chat_id, telegram_chat_title')
    .eq('id', order.author_page_id)
    .maybeSingle()

  if (authorPageError) throw authorPageError

  if (!authorPage?.telegram_chat_id) {
    return { sent: false, reason: 'telegram_not_linked' }
  }

  await sendTelegramMessageWithRetry(await buildAuthorStoreBookOrderTelegramMessage(order, authorPage), {
    chat_id: String(authorPage.telegram_chat_id),
    reply_markup: authorStoreBookOrderKeyboard(order),
  })

  return { sent: true }
}


async function sendAuthorStoreAdminOrderReviewAlert(order) {
  const chatId = process.env.TELEGRAM_AUTHOR_STORE_ADMIN_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID

  if (!chatId) {
    return { sent: false, reason: 'admin_chat_id_not_configured' }
  }

  const items = Array.isArray(order?.items) ? order.items : []
  const hasPdf = items.some((item) => String(item.product_type || '').toLowerCase() === 'pdf')
  const hasBook = items.some((item) => String(item.product_type || '').toLowerCase() === 'book')
  const orderType = hasPdf && !hasBook ? 'PDF Order' : hasBook && !hasPdf ? 'Book Order' : 'Mixed Order'

  const buyerProfile = order.buyer_profile || {}
  const buyerName = buyerProfile.name || buyerProfile.buyer_name || order.buyer_name || 'Reader'
  const buyerPhone = buyerProfile.phone_number || buyerProfile.buyer_phone || order.buyer_phone || '-'
  const buyerAddress = buyerProfile.delivery_address || order.delivery_address || '-'

  const productLines = items.length
    ? items.map((item, index) => {
        const title = item.product_title || item.title || 'Product'
        const type = String(item.product_type || '').toUpperCase() || 'ITEM'
        const quantity = Number(item.quantity || 1)
        const total = Number(item.total_price || item.total_usd || 0).toFixed(2)

        return `${index + 1}. ${html(title)} (${html(type)}) × ${quantity} — $${total}`
      })
    : ['No item data']

  const text = [
    '🧾 <b>Author Store Order Review</b>',
    '',
    `<b>Type:</b> ${html(orderType)}`,
    ...buildAuthorStoreAttributionReportLines(order),
    `<b>Order ID:</b> <code>${html(order.order_id || order.order_number || order.id)}</code>`,
    `<b>Status:</b> ${html(order.status || order.order_status || 'under_review')}`,
    '',
    '<b>Products</b>',
    ...productLines,
    '',
    '<b>Reader</b>',
   `Order buyer: ${html(buyerName)}`,
...await orderPaymentReportIdentityLines(supabase, order),
    `Phone: ${html(buyerPhone)}`,
    `Address: ${html(buyerAddress)}`,
    '',
    '<b>Payment</b>',
    `Product subtotal: $${Number(order.product_subtotal_usd || order.subtotal_usd || 0).toFixed(2)}`,
    `Delivery fee: $${Number(order.delivery_fee_usd || 0).toFixed(2)}`,
    `Total paid: $${Number(order.total_usd || order.total_amount || 0).toFixed(2)}`,
    `Platform fee: $${Number(order.platform_fee_usd || 0).toFixed(2)}`,
    `Author income: $${Number(order.author_income_usd || 0).toFixed(2)}`,
    '',
    'Admin, please check the money before confirming.',
  ].join('\n')

  await sendTelegramMessage(text, {
    chat_id: chatId,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: '✅ Confirm',
            callback_data: `author_order_confirm:${order.order_id || order.order_number}`,
          },
          {
            text: '❌ Cancel',
            callback_data: `author_order_cancel:${order.order_id || order.order_number}`,
          },
        ],
        [
          {
            text: '🔎 Open Author Orders',
            url: 'https://admin.shadowerabook.site/author-store/review',
          },
        ],
      ],
    },
  })

  return { sent: true }
}

  


export async function sendAuthorStorePdfCompletedReports(order, options = {}) {
  // Only the manual-report coordinator uses selective delivery. Normal checkout keeps its established behavior.
  const selective = Array.isArray(options.onlyRecipients)
  const selected = selective ? new Set(options.onlyRecipients) : null
  const items = Array.isArray(order?.items) ? order.items : []
  const pdfItems = items.filter((item) => String(item.product_type || item.type || '').toLowerCase() === 'pdf')
  if (!pdfItems.length || String(order?.payment_status || '').toLowerCase() !== 'paid' || String(order?.pdf_unlock_status || '').toLowerCase() !== 'unlocked') return

  const reportStartedMs = Date.now()
  const reportStartedAt = new Date(reportStartedMs).toISOString()

  let authorPage = null
  try {
    const { data, error } = await supabase
      .from('author_pages')
      .select('page_name, page_username, telegram_chat_id')
      .eq('id', order.author_page_id)
      .maybeSingle()
    if (error) throw error
    authorPage = data
  } catch (error) {
    console.error('AUTHOR PDF REPORT PAGE LOOKUP ERROR:', error)
    if (selective) throw error
  }

  const buyer = order.buyer_profile || {}
  const message = [
    '📄 <b>AUTHOR PDF SOLD</b>',
    '',
    `📄 Page: <b>${html(authorPage?.page_name || 'Author Page')}</b>`,
    authorPage?.page_username ? `🔗 Username: @${html(authorPage.page_username)}` : '',
    ...buildAuthorStoreAttributionReportLines(order, 'pdf'),
    '',
    `📦 Order ID: <code>${html(getAuthorStoreOrderPublicId(order))}</code>`,
    `💵 Amount: <b>${html(moneyFormatAttribution(order.total_usd || order.total_amount))}</b>`,
    order.aba_transaction_id ? `🧾 Trx ID: <code>${html(order.aba_transaction_id)}</code>` : '',
    '',
   `👤 Buyer: <b>${html(buyer.name || order.buyer_name || order.buyer_id || 'Reader')}</b>`,
...await orderPaymentReportIdentityLines(supabase, order),
    buyer.phone_number || order.buyer_phone ? `📞 Phone: <code>${html(buyer.phone_number || order.buyer_phone)}</code>` : '',
    '',
    '<b>PDF:</b>',
    ...pdfItems.slice(0, 8).map((item) => `- ${html(item.product_title || item.title || 'PDF')} x${html(item.quantity || 1)}`),
    `💜 Author Income: <b>${html(moneyFormatAttribution(order.author_income_usd))}</b>`,
    '',
    'Status: <b>Completed</b>',
    'PDF available in Reader Library Purchased.',
  ].filter(Boolean).join('\n')

  const recipients = [
    {
      name: 'admin',
      chatId: process.env.TELEGRAM_AUTHOR_STORE_ADMIN_CHAT_ID || process.env.TELEGRAM_AUTHOR_STORE_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID,
      send: sendTelegramMessage,
    },
    {
      name: 'author',
      chatId: authorPage?.telegram_chat_id,
      send: sendAuthorStoreTelegramMessage,
    },
  ]
  const results = selective ? { ...(order.request_payload?.pdf_telegram_reports || {}) } : {}
  const reportPreparedMs = Date.now()

  for (const recipient of recipients) {
    if (selective && !selected.has(recipient.name)) continue
    if (selective && (results[recipient.name]?.status === 'sent' ||
      (recipient.name === 'author' && order.telegram_status === 'sent'))) {
      if (recipient.name === 'author' && results.author?.status !== 'sent') results.author = { status: 'sent', sent_at: order.telegram_sent_at || null }
      continue
    }
    if (!recipient.chatId) {
      results[recipient.name] = {
        status: 'not_linked',
        ...(selective ? { retry_safe: true } : {}),
      }
      continue
    }

    const startedMs = Date.now()
    const startedAt = new Date(startedMs).toISOString()

    try {
      const response = await recipient.send(message, {
        chat_id: String(recipient.chatId),
      })

      if (response?.ok !== true) {
        if (selective && response?.skipped === true) {
          results[recipient.name] = { status: 'not_configured', retry_safe: true, attempted_at: startedAt }
          continue
        }
        throw new Error('Telegram did not confirm delivery')
      }

      const finishedMs = Date.now()

      results[recipient.name] = {
        status: 'sent',
        attempted_at: startedAt,
        sent_at: new Date(finishedMs).toISOString(),
        duration_ms: Math.max(0, finishedMs - startedMs),
      }
    } catch (error) {
      const finishedMs = Date.now()

      // A timeout/network/invalid response can mean Telegram accepted the message.
      // Never advertise an ambiguous result as safe to resend.
      const definitelyRejected = /^TELEGRAM_HTTP_(400|401|403|404|429)$/.test(String(error?.code || ''))
      results[recipient.name] = {
        status: selective && !definitelyRejected ? 'review_required' : 'failed',
        ...(selective ? { retry_safe: definitelyRejected } : {}),
        attempted_at: startedAt,
        failed_at: new Date(finishedMs).toISOString(),
        duration_ms: Math.max(0, finishedMs - startedMs),
        error: String(error?.message || error).slice(0, 500),
      }

      console.error(
        `AUTHOR PDF ${recipient.name.toUpperCase()} TELEGRAM REPORT ERROR:`,
        error
      )
    }
  }

  const reportFinishedMs = Date.now()
  const now = new Date(reportFinishedMs).toISOString()
  const authorReport = results.author || { status: 'not_linked' }
  let saveQuery = supabase
    .from('author_store_orders')
    .update({
      request_payload: {
        ...(order.request_payload && typeof order.request_payload === 'object' ? order.request_payload : {}),
                pdf_telegram_reports: {
          ...results,
          attempted_at: now,
          timing_version: 1,
          started_at: reportStartedAt,
          prepared_at: new Date(reportPreparedMs).toISOString(),
          finished_at: now,
          prepare_duration_ms: Math.max(
            0,
            reportPreparedMs - reportStartedMs
          ),
          total_duration_ms: Math.max(
            0,
            reportFinishedMs - reportStartedMs
          ),
        },
      },
      ...(!selective || selected.has('author') ? {
        telegram_status: selective && ['review_required', 'not_configured'].includes(authorReport.status) ? 'failed' : authorReport.status,
        telegram_sent_at: authorReport.status === 'sent' ? (selective ? (authorReport.sent_at || now) : now) : null,
        telegram_error: authorReport.error || (authorReport.status === 'not_linked' ? 'Author Telegram group is not linked.' : ''),
      } : {}),
      updated_at: now,
    })
    .eq('id', order.id)
  if (selective) {
    // The coordinator owns the row at this revision; do not overwrite newer data.
    saveQuery = saveQuery.eq('updated_at', order.updated_at).select('id').maybeSingle()
  }
  const { data: saved, error: saveError } = await saveQuery
  if (saveError) console.error('AUTHOR PDF REPORT STATUS SAVE ERROR:', saveError)
  if (selective && (saveError || !saved)) throw new Error('MANUAL_PDF_REPORT_STATUS_UNCERTAIN')
  if (selective) return { admin: results.admin, author: results.author }
}

function publicOrder(order) {
  return {
    id: order.id,
    author_page_id: order.author_page_id,
    buyer_id: order.buyer_id,
    order_id: order.order_id || '',
    order_number: order.order_number || order.order_id || '',
    aba_transaction_id: order.aba_transaction_id || '',
    buyer_name: order.buyer_name || '',
    buyer_phone: order.buyer_phone || '',
    buyer_email: order.buyer_email || '',
    delivery_address: order.delivery_address || '',
    subtotal: Number(order.subtotal || 0),
    delivery_fee: Number(order.delivery_fee || order.delivery_fee_usd || 0),
    total_amount: Number(order.total_amount || order.total_usd || 0),
    total_usd: Number(order.total_usd || order.total_amount || 0),
    product_subtotal_usd: Number(order.product_subtotal_usd || order.subtotal_usd || order.subtotal || 0),
    platform_fee_rate: Number(order.platform_fee_rate || 0.10),
    platform_fee_usd: Number(order.platform_fee_usd || 0),
    author_income_usd: Number(order.author_income_usd || 0),
    payment_status: order.payment_status || 'pending',
    status: order.status || order.order_status || 'pending',
    order_status: order.order_status || order.status || 'pending',
    author_prepare_status: order.author_prepare_status || 'to_prepare',
    author_prepared_at: order.author_prepared_at || null,
    author_prepared_source: order.author_prepared_source || '',
    note: order.note || '',
    created_at: order.created_at,
    updated_at: order.updated_at,
    items: Array.isArray(order.items)
      ? order.items.map((item) => ({
          id: item.id,
          product_id: item.product_id,
          product_title: item.product_title || item.title || '',
          title: item.title || item.product_title || '',
          product_type: item.product_type || 'book',
          cover_url: item.cover_url || '',
          quantity: Number(item.quantity || 1),
          unit_price: Number(item.unit_price || item.unit_price_usd || 0),
          unit_price_usd: Number(item.unit_price_usd || item.unit_price || 0),
          total_price: Number(item.total_price || item.total_usd || 0),
          total_usd: Number(item.total_usd || item.total_price || 0),
          platform_fee_rate: Number(item.platform_fee_rate || 0.10),
          platform_fee_usd: Number(item.platform_fee_usd || 0),
          author_income_usd: Number(item.author_income_usd || 0),
        }))
      : [],
  }
}


const AUTHOR_STORE_ORDER_SUMMARY_TTL = 3 * 60 * 1000
const AUTHOR_STORE_ORDER_SUMMARY_LIMIT = 1000
const authorStoreOrderSummaryCache = new Map()

export async function getMyAuthorStoreOrders(req, res) {
  try {
    const userId = req.user?.user_id
    const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page) || 1)))
    const limit = Math.min(20, Math.max(1, Math.floor(Number(req.query.limit) || 20)))
    const type = String(req.query.type || 'all').trim().toLowerCase()
    const prepareStatus = String(req.query.prepare_status || 'all').trim().toLowerCase()
    const q = String(req.query.q || '').trim().slice(0, 100)

    if (!userId) return res.status(401).json({ ok: false, message: 'Unauthorized' })
    if (!['all', 'book', 'pdf'].includes(type)) {
      return res.status(400).json({ ok: false, message: 'Invalid order type' })
    }
    if (!['all', 'to_prepare', 'preparing'].includes(prepareStatus)) {
      return res.status(400).json({ ok: false, message: 'Invalid prepare status' })
    }

    const authorPage = await getMyAuthorPage(userId)
    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const approved = 'payment_status.eq.paid,order_status.in.(confirmed,preparing,shipped,completed),and(order_status.is.null,status.in.(confirmed,preparing,shipped,completed))'
    const summaryKey = `${userId}:${authorPage.id}`
    let summary = authorStoreOrderSummaryCache.get(summaryKey)

    if (!summary || Date.now() >= summary.expiresAt) {
      let offset = 0
      let ordersCount = 0
      let grossRevenue = 0
      let platformFee = 0
      let authorIncome = 0

      for (;;) {
        const { data, error } = await supabase
          .from('author_store_orders')
          .select('id,product_subtotal_usd,subtotal_usd,subtotal,platform_fee_usd,author_income_usd')
          .eq('author_page_id', authorPage.id)
          .or(approved)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + AUTHOR_STORE_ORDER_SUMMARY_LIMIT - 1)

        if (error) throw error
        const rows = Array.isArray(data) ? data : []

        for (const order of rows) {
          ordersCount += 1
          grossRevenue += Number(order.product_subtotal_usd || order.subtotal_usd || order.subtotal || 0)
          platformFee += Number(order.platform_fee_usd || 0)
          authorIncome += Number(order.author_income_usd || 0)
        }

        if (rows.length < AUTHOR_STORE_ORDER_SUMMARY_LIMIT) break
        offset += AUTHOR_STORE_ORDER_SUMMARY_LIMIT
      }

      summary = {
        expiresAt: Date.now() + AUTHOR_STORE_ORDER_SUMMARY_TTL,
        data: {
          orders_count: ordersCount,
          total_orders: ordersCount,
          revenue: Number(authorIncome.toFixed(2)),
          gross_revenue: Number(grossRevenue.toFixed(2)),
          platform_fee: Number(platformFee.toFixed(2)),
          author_income: Number(authorIncome.toFixed(2)),
        },
      }
      authorStoreOrderSummaryCache.delete(summaryKey)
      authorStoreOrderSummaryCache.set(summaryKey, summary)
      while (authorStoreOrderSummaryCache.size > 200) {
        authorStoreOrderSummaryCache.delete(authorStoreOrderSummaryCache.keys().next().value)
      }
    }

    if (String(req.query.summary_only || '') === '1') {
      return res.status(200).json({
        ok: true,
        summary: summary.data,
        orders: [],
        pagination: { page: 1, limit, total: 0, total_pages: 1, has_next: false, has_prev: false },
      })
    }

    const selects = ['*', 'items:author_store_order_items(*)']
    if (type !== 'all') selects.push('type_match:author_store_order_items()')
    if (q) selects.push('item_search:author_store_order_items()')

    let query = supabase
      .from('author_store_orders')
      .select(selects.join(','), { count: 'exact' })
      .eq('author_page_id', authorPage.id)
      .or(approved)

    if (type !== 'all') {
      query = query.eq('type_match.product_type', type).not('type_match', 'is', null)
    }

    if (prepareStatus === 'preparing') {
      query = query.eq('author_prepare_status', 'preparing')
    } else if (prepareStatus === 'to_prepare') {
      query = query.or('author_prepare_status.is.null,author_prepare_status.neq.preparing')
    }

    if (q) {
      const term = q.replace(/[(),%*"\\]/g, ' ').trim()
      if (term) {
        query = query.or(
          `product_title.ilike.%${term}%,product_type.ilike.%${term}%`,
          { referencedTable: 'item_search' }
        )
        const filters = [
          'order_id',
          'order_number',
          'aba_transaction_id',
          'buyer_name',
          'buyer_phone',
          'buyer_email',
        ].map((name) => `${name}.ilike.%${term}%`)
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term)) {
          filters.push(`id.eq.${term}`)
        }
        filters.push('item_search.not.is.null')
        query = query.or(filters.join(','))
      }
    }

    const from = (page - 1) * limit
    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + limit - 1)

    if (error) throw error

    const orders = (data || []).map(publicOrder)
    const total = Number(count || 0)
    const totalPages = Math.max(1, Math.ceil(total / limit))

    return res.status(200).json({
      ok: true,
      type,
      prepare_status: prepareStatus,
      summary: summary.data,
      orders,
      pagination: {
        page,
        limit,
        total,
        total_pages: totalPages,
        has_next: from + orders.length < total,
        has_prev: page > 1,
      },
      page,
      limit,
      total,
      shown: orders.length,
      total_pages: totalPages,
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE ORDERS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load store orders', error: error.message })
  }
}

export async function markMyAuthorStoreOrderPreparing(req, res) {
  try {
    const userId = req.user?.user_id
    const orderId = String(req.params.orderId || '').trim()

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!orderId) {
      return res.status(400).json({ ok: false, message: 'Order ID is required' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data: order, error: orderError } = await supabase
      .from('author_store_orders')
      .select('*, items:author_store_order_items(*)')
      .eq('author_page_id', authorPage.id)
      .or(`id.eq.${orderId},order_id.eq.${orderId},order_number.eq.${orderId}`)
      .maybeSingle()

    if (orderError) throw orderError

    if (!order) {
      return res.status(404).json({ ok: false, message: 'Order not found' })
    }

    const status = String(order.order_status || order.status || '').toLowerCase()
    const paymentStatus = String(order.payment_status || '').toLowerCase()
    const approved =
      paymentStatus === 'paid' ||
      status === 'confirmed' ||
      status === 'preparing' ||
      status === 'shipped' ||
      status === 'completed'

    if (!approved) {
      return res.status(400).json({ ok: false, message: 'Only approved orders can be marked preparing' })
    }

    const { data: updatedOrder, error: updateError } = await supabase
      .from('author_store_orders')
      .update({
        author_prepare_status: 'preparing',
        author_prepared_at: new Date().toISOString(),
        author_prepared_source: 'web',
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .select('*, items:author_store_order_items(*)')
      .single()

    if (updateError) throw updateError

    return res.status(200).json({
      ok: true,
      order: publicOrder(updatedOrder),
    })
  } catch (error) {
    console.error('MARK MY AUTHOR STORE ORDER PREPARING ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to mark order preparing', error: error.message })
  }
}


export async function createAuthorStoreOrder(req, res) {
  try {
    const buyerId = req.user?.user_id || null
    const pageUsername = normalizePageUsername(req.body.page_username || req.body.pageUsername)
    const items = Array.isArray(req.body.items) ? req.body.items : []

    if (!pageUsername) {
      return res.status(400).json({ ok: false, message: 'Page username is required' })
    }

    if (!items.length) {
      return res.status(400).json({ ok: false, message: 'Order items are required' })
    }

    const { data: authorPage, error: pageError } = await supabase
      .from('author_pages')
      .select('id')
      .eq('page_username', pageUsername)
      .eq('status', 'active')
      .maybeSingle()

    if (pageError) throw pageError

    if (!authorPage) {
      return res.status(404).json({ ok: false, message: 'Author page not found' })
    }

    const productIds = items.map((item) => item.product_id || item.productId).filter(Boolean)

    const { data: products, error: productsError } = await supabase
      .from('author_store_products')
      .select('*')
      .in('id', productIds)
      .eq('author_page_id', authorPage.id)
      .eq('status', 'active')

    if (productsError) throw productsError

    const productMap = new Map((products || []).map((product) => [product.id, product]))
    const orderItems = []

    for (const item of items) {
      const productId = item.product_id || item.productId
      const product = productMap.get(productId)

      if (!product) {
        return res.status(400).json({ ok: false, message: 'Invalid product in order' })
      }

      const quantity = Math.max(1, cleanInteger(item.quantity, 1))
      const productType = String(product.product_type || 'book').toLowerCase()
      const quantityAvailable = Number(product.stock_quantity || 0)

      if (productType === 'book' && !product.pre_order && quantityAvailable <= 0) {
        return res.status(400).json({ ok: false, message: `${product.title} is sold out` })
      }

      if (productType === 'book' && !product.pre_order && quantity > quantityAvailable) {
        return res.status(400).json({ ok: false, message: `${product.title} has only ${quantityAvailable} in stock` })
      }

      const unitPrice = Number(product.sale_price || product.original_price || 0)
      const itemTotal = Number((unitPrice * quantity).toFixed(2))
      const itemIncome = calculateAuthorStoreIncome(itemTotal)

orderItems.push({
  product_id: product.id,
  product_title: product.title || '',
  product_type: product.product_type || 'book',
  cover_url: product.cover_url || '',
  quantity,
  unit_price: unitPrice,
  total_price: itemTotal,
  platform_fee_rate: itemIncome.platform_fee_rate,
  platform_fee_usd: itemIncome.platform_fee_usd,
  author_income_usd: itemIncome.author_income_usd,
})
    }

    const promoUsedQuantities = await getAuthorStorePromoUsedQuantities(authorPage.id)
const promoOrderItems = applyAuthorStorePromoIncome(
  orderItems.map((item) => ({
    ...item,
    title: item.product_title || item.title || '',
    unit_price_usd: item.unit_price,
    total_usd: item.total_price,
  })),
  promoUsedQuantities
).map((item) => ({
  ...item,
  unit_price: item.unit_price_usd,
  total_price: item.total_usd,
}))

const subtotal = Number(promoOrderItems.reduce((sum, item) => sum + Number(item.total_price || 0), 0).toFixed(2))
const deliveryFee = cleanNumber(req.body.delivery_fee ?? req.body.deliveryFee, 0)
const totalAmount = Number((subtotal + deliveryFee).toFixed(2))
const income = sumAuthorStoreIncomeItems(promoOrderItems)
const orderNumber = `AS-${Date.now()}-${Math.floor(Math.random() * 9000 + 1000)}`
    const { data: order, error: orderError } = await supabase
      .from('author_store_orders')
      .insert({
        author_page_id: authorPage.id,
        buyer_id: buyerId,
        order_number: orderNumber,
        buyer_name: cleanText(req.body.buyer_name || req.body.buyerName),
        buyer_phone: cleanText(req.body.buyer_phone || req.body.buyerPhone),
        buyer_email: cleanText(req.body.buyer_email || req.body.buyerEmail),
        delivery_address: cleanText(req.body.delivery_address || req.body.deliveryAddress),
       subtotal,
delivery_fee: deliveryFee,
total_amount: totalAmount,
subtotal_usd: subtotal,
delivery_fee_usd: deliveryFee,
total_usd: totalAmount,
product_subtotal_usd: subtotal,
platform_fee_rate: income.platform_fee_rate,
platform_fee_usd: income.platform_fee_usd,
author_income_usd: income.author_income_usd,
payment_status: 'pending',
order_status: 'pending',
note: cleanText(req.body.note),
updated_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (orderError) throw orderError

    const { data: createdItems, error: itemsError } = await supabase
  .from('author_store_order_items')
  .insert(promoOrderItems.map((item) => ({ ...item, order_id: order.id })))
  .select()

    if (itemsError) {
  const { error: markError } = await supabase
    .from('author_store_orders')
    .update({
      status: 'failed',
      order_status: 'failed',
      payment_status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .eq('status', 'waiting_payment')
    .eq('payment_status', 'pending')

  if (markError) {
    console.error('AUTHOR STORE FAILED ORDER UPDATE:', markError)
  }

  throw itemsError
}

    return res.status(201).json({
      ok: true,
      message: 'Order created',
      order: publicOrder({ ...order, items: createdItems || [] }),
    })
  } catch (error) {
    console.error('CREATE AUTHOR STORE ORDER ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to create order', error: error.message })
  }
}


export async function createAuthorStoreOrderPayment(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) return res.status(401).json({ ok: false, message: 'User is required' })

    const user = await getUserProfile(userId)
    const buyerProfile = await getBuyerProfileForAuthorStore(userId)

    const builtOrder = await buildAuthorStoreOrderItems(req.body.items)
    const authorPageId = builtOrder.authorPageId
    let orderItems = await applyDiscoverAuthorStoreCheckoutPrices(req.body.items, builtOrder.orderItems, { readerId: userId })
    const needsDelivery = orderItems.some((item) => String(item.product_type || '').toLowerCase() === 'book')

    if (needsDelivery && (!buyerProfile?.phone_number || !buyerProfile?.delivery_address)) {
      return res.status(400).json({ ok: false, message: 'Buyer profile is required before payment' })
    }
    const promoUsedQuantities = await getAuthorStorePromoUsedQuantities(authorPageId)
    orderItems = applyAuthorStorePromoIncome(orderItems, promoUsedQuantities)
    const subtotal = Number(orderItems.reduce((total, item) => total + item.total_usd, 0).toFixed(2))
    const requestedDelivery = req.body?.delivery_company

if (
  needsDelivery &&
  requestedDelivery != null &&
  (typeof requestedDelivery !== 'object' || Array.isArray(requestedDelivery))
) {
  return res.status(400).json({
    ok: false,
    code: 'DELIVERY_COMPANY_INVALID',
    message: 'Invalid delivery company selection',
  })
}

const requestedCompanyKey = String(
  requestedDelivery?.key ??
  requestedDelivery?.company_key ??
  'jnt'
).trim().toLowerCase()

const availableCompanies = needsDelivery
  ? await getAuthorCheckoutDeliverySettings(authorPageId)
  : []

const chosenCompany = needsDelivery
  ? availableCompanies.find((company) => company.company_key === requestedCompanyKey)
  : null

if (needsDelivery && !chosenCompany) {
  return res.status(400).json({
    ok: false,
    code: 'DELIVERY_COMPANY_UNAVAILABLE',
    message: 'Selected delivery company is no longer available',
  })
}

const deliveryFee = chosenCompany ? chosenCompany.fee_usd : 0
const total = Number((subtotal + deliveryFee).toFixed(2))
const income = sumAuthorStoreIncomeItems(orderItems)

const deliveryCompany = chosenCompany
  ? {
      key: chosenCompany.company_key,
      name: chosenCompany.company_name,
      shortName: chosenCompany.short_name,
      fee: chosenCompany.fee_usd,
      logo: chosenCompany.logo_url || (
        chosenCompany.company_key === 'jnt'
          ? '/assets/Icons/J%26T.svg'
          : '/assets/Icons/VET.svg'
      ),
    }
  : null
    const cartSignature = createAuthorCartSignature(
  orderItems,
  deliveryCompany,
  authorPageId
)

if (needsDelivery) {
  const { data: unresolvedOrder, error: unresolvedError } = await supabase
    .from('author_store_orders')
    .select('*')
    .eq('buyer_id', userId)
    .eq('cart_signature', cartSignature)
    .eq('payment_status', 'pending')
    .in('status', [
      'waiting_payment',
      'expired',
      'under_review',
      'amount_mismatch',
    ])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (unresolvedError) throw unresolvedError

  if (unresolvedOrder) {
    return res.status(200).json({
      ok: true,
      reused: true,
      order: publicAuthorPaymentOrder(unresolvedOrder),
    })
  }
}

const activeWindowStart = new Date(
  Date.now() - 20 * 60 * 1000
).toISOString()

    const { data: currentOrder, error: currentOrderError } = await supabase
      .from('author_store_orders')
      .select('*')
      .eq('buyer_id', userId)
      .eq('status', 'waiting_payment')
      .eq('cart_signature', cartSignature)
      .gte('created_at', activeWindowStart)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (currentOrderError) throw currentOrderError

  if (
  currentOrder &&
  Date.parse(currentOrder.expires_at || '') > Date.now() + 10000 &&
  currentOrder.payment_status === 'pending' &&
  Number(currentOrder.total_usd) === total &&
  Number(currentOrder.delivery_fee_usd || 0) === deliveryFee &&
  (
    Boolean(String(currentOrder.qr_image || '').trim()) ||
    /^https:\/\//i.test(String(currentOrder.checkout_url || '')) ||
    /^(https:|abamobilebank:)\/\//i.test(String(currentOrder.deeplink || ''))
  )
) {
      return res.status(200).json({
        ok: true,
        reused: true,
        order: publicAuthorPaymentOrder(currentOrder),
      })
    }

    const orderId = createAuthorStorePaymentOrderId()

    const payItems = orderItems.map((item) => ({
      name: item.title,
      quantity: item.quantity,
      price: item.unit_price_usd,
    }))

    if (needsDelivery) {
      payItems.push({
        name: `${deliveryCompany.shortName || deliveryCompany.name || 'Delivery'} delivery fee`,
        quantity: 1,
        price: deliveryFee,
      })
    }

    const amount = formatUsd(total)
    
const payload = {
  ...buildAuthorStorePayWayPayload({
    orderId,
    amount,
    user,
    phone: buyerProfile?.phone_number || '',
    payItems,
  }),
  lifetime: 15,
  payment_method: 'aba_payment_link',
}

const sharedPaymentLink = String(
  process.env.ABA_PAYMENT_LINK_URL ||
  'https://link.payway.com.kh/ABAPAYnw446278Y'
).trim()

if (!/^https:\/\/link\.payway\.com\.kh\/\S+$/i.test(sharedPaymentLink)) {
  const error = new Error('Shared ABA PayWay link is invalid')
  error.statusCode = 503
  error.code = 'ABA_PAYWAY_LINK_UNAVAILABLE'
  throw error
}

const aba = {
  configured: true,
  aba_transaction_id: '',
  qr_string: '',
  qr_image: '',
  checkout_url: sharedPaymentLink,
  deeplink: '',
  raw: { mode: 'shared_aba_payment_link' },
}

const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()

    const { data: order, error: orderError } = await supabase
      .from('author_store_orders')
      .insert({
        author_page_id: authorPageId,
        buyer_id: userId,
        order_id: orderId,
        order_number: orderId,
        cart_signature: cartSignature,
        aba_transaction_id: aba.aba_transaction_id || null,
        items: orderItems,
        buyer_profile: {
          name: user?.name || user?.username || '',
          phone_number: buyerProfile?.phone_number || '',
          telegram_username: buyerProfile?.telegram_username || '',
          facebook_link: buyerProfile?.facebook_link || '',
          province_city: buyerProfile?.province_city || '',
          delivery_address: needsDelivery ? buyerProfile?.delivery_address || '' : '',
          delivery_note: needsDelivery ? buyerProfile?.delivery_note || '' : '',
        },
        delivery_company: deliveryCompany,
        buyer_name: user?.name || user?.username || '',
        buyer_phone: buyerProfile?.phone_number || '',
        buyer_email: user?.email || '',
        delivery_address: needsDelivery ? buyerProfile?.delivery_address || '' : '',
        subtotal,
        delivery_fee: deliveryFee,
        total_amount: total,
        subtotal_usd: subtotal,
        delivery_fee_usd: deliveryFee,
        total_usd: total,
        product_subtotal_usd: subtotal,
        platform_fee_rate: income.platform_fee_rate,
        platform_fee_usd: income.platform_fee_usd,
        author_income_usd: income.author_income_usd,
        currency: payload.currency,
        qr_string: aba.qr_string || null,
        qr_image: aba.qr_image || null,
        checkout_url: aba.checkout_url || null,
        deeplink: aba.deeplink || null,
        status: 'waiting_payment',
        payment_status: 'pending',
        order_status: 'waiting_payment',
        note: needsDelivery ? buyerProfile?.delivery_note || '' : '',
        request_payload: {
          ...payload,
          checkout_attribution: await attachSellerPdfCheckoutFundingSnapshot(
          buildAuthorStoreCheckoutAttribution(orderItems), orderItems,
          { authorPageId, resolveShare: getSellerPdfAuthorShareSnapshot }
        ),
        },
        aba_payload: aba.raw || {},
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .select('*')
      .single()

    if (orderError) throw orderError

    const { error: itemsError } = await supabase
      .from('author_store_order_items')
      .insert(orderItems.map((item) => ({
    order_id: order.id,
    product_id: item.product_id,
    product_title: item.product_title,
    product_type: item.product_type,
    cover_url: item.cover_url,
    quantity: item.quantity,
    unit_price: item.unit_price_usd,
    total_price: item.total_usd,
    platform_fee_rate: item.platform_fee_rate,
    platform_fee_usd: item.platform_fee_usd,
    author_income_usd: item.author_income_usd,
      })))

    
if (itemsError) {
  const { error: markError } = await supabase
    .from('author_store_orders')
    .update({
      status: 'failed',
      order_status: 'failed',
      payment_status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .eq('status', 'waiting_payment')
    .eq('payment_status', 'pending')

  if (markError) {
    console.error('AUTHOR STORE FAILED PAYMENT ORDER UPDATE:', markError)
  }

  throw itemsError
}

return res.status(201).json({
  ok: true,
  configured: aba.configured,
  order: publicAuthorPaymentOrder(order),
})

  } catch (error) {
    console.error('CREATE AUTHOR STORE ORDER PAYMENT ERROR:', error)

const isDuplicatePdf =
  String(error?.code || '') === '23505' &&
     /PDF_ALREADY_PURCHASED|PDF_EXISTING_ORDER|PDF_PAYMENT_EXISTS_CHECK_PREVIOUS_ORDER/.test(
    String(error?.message || '')
  )

return res.status(
  isDuplicatePdf ? 409
    : [409, 503].includes(error.statusCode) ? error.statusCode
    : 500
).json({
  ok: false,
  code: isDuplicatePdf
    ? String(error.message).includes('PDF_ALREADY_PURCHASED')
      ? 'PDF_ALREADY_PURCHASED'
      : 'PDF_PAYMENT_PENDING'
    : error.code || 'AUTHOR_STORE_PAYMENT_FAILED',
  message: isDuplicatePdf
    ? 'This PDF already has a purchase or existing order. Please check your Library or previous payment.'
    : error.message || 'Failed to create Author Store payment',
})
  }
}

export async function getAuthorStoreOrderStatus(req, res) {
  try {
    const userId = getUserId(req)
    const orderId = String(req.params.orderId || '').trim()

    if (!userId) return res.status(401).json({ ok: false, message: 'User is required' })

    const { data, error } = await supabase
      .from('author_store_orders')
      .select('*')
      .eq('order_id', orderId)
      .eq('buyer_id', userId)
      .maybeSingle()

    if (error) throw error
    if (!data) return res.status(404).json({ ok: false, message: 'Author Store order not found' })

    return res.status(200).json({ ok: true, order: publicAuthorPaymentOrder(data) })
  } catch (error) {
    console.error('GET AUTHOR STORE ORDER STATUS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load Author Store order status' })
  }
}

export async function getMyAuthorStoreBuyerOrders(req, res) {
  try {
    const userId = getUserId(req)
    if (!userId) return res.status(401).json({ ok: false, message: 'User is required' })

    const allowedStatuses = [
      'waiting_payment', 'pending', 'under_review', 'amount_mismatch',
      'confirmed', 'preparing', 'shipped', 'completed',
      'cancelled', 'rejected', 'refunded', 'expired',
    ]
    const paginated = ['page', 'limit', 'status', 'q'].some((key) => req.query?.[key] !== undefined)
    const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query?.page) || 1)))
    const limit = Math.min(20, Math.max(1, Math.floor(Number(req.query?.limit) || 20)))
    const status = String(req.query?.status || 'all').trim().toLowerCase()
    const statusGroups = {
      waiting: ['waiting_payment', 'pending'],
      review: ['under_review', 'amount_mismatch'],
      confirmed: ['confirmed'],
      preparing: ['preparing'],
      shipped: ['shipped'],
      completed: ['completed'],
      cancelled: ['cancelled', 'rejected', 'refunded', 'expired'],
    }

    if (status !== 'all' && !statusGroups[status]) {
      return res.status(400).json({ ok: false, message: 'Invalid order status' })
    }

    let query = supabase
      .from('author_store_orders')
      .select('*, items:author_store_order_items(id, product_id, product_title, product_type, cover_url, quantity, unit_price, total_price)', paginated ? { count: 'exact' } : undefined)
      .eq('buyer_id', userId)
      .in('status', statusGroups[status] || allowedStatuses)

    if (paginated) {
      const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()
      query = query.gte('created_at', cutoff)
      const term = String(req.query?.q || '').trim().slice(0, 100).replace(/[^\p{L}\p{N}_-]/gu, '')
      if (term) {
        query = query.or(`order_id.ilike.%${term}%,order_number.ilike.%${term}%,aba_transaction_id.ilike.%${term}%`)
      }
      query = query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range((page - 1) * limit, page * limit - 1)
    } else {
      query = query.order('created_at', { ascending: false }).limit(50)
    }

    const { data, count, error } = await query
    if (error) throw error

    const orders = (data || []).map(publicAuthorPaymentOrder)
    if (!paginated) return res.status(200).json({ ok: true, orders })

    const total = Number(count || 0)
    return res.status(200).json({
      ok: true,
      orders,
      page,
      limit,
      total,
      shown: orders.length,
      total_pages: Math.max(Math.ceil(total / limit), 1),
      has_next: page * limit < total,
      has_prev: page > 1,
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE BUYER ORDERS ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load Author Store orders' })
  }
}

export async function getAdminAuthorStoreOrders(req, res) {
  try {
    const page = Math.max(Number(req.query.page || 1), 1)
    const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100)
    const status = String(req.query.status || 'under_review').trim()
    const type = String(req.query.type || 'all').trim().toLowerCase()
    const q = String(req.query.q || '').trim().toLowerCase()

    const adminHistoryWindowStart = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()

    let query = supabase
  .from('author_store_orders')
  .select('*, items:author_store_order_items(*)')

const exactOrderId = /^a[a-z0-9]{8,19}$/i.test(q)

if (exactOrderId) {
  query = query.eq('order_id', q.toUpperCase())
} else if (!isAdminAuthorUnresolvedFilter(status)) {
  query = query.gte('created_at', adminHistoryWindowStart)
}

query = applyAdminAuthorOrderFilter(
  query,
  status,
  AUTHOR_STORE_ADMIN_STATUSES
)

    const { data, error } = await query
      .order('updated_at', { ascending: false })
      .limit(1000)

    if (error) throw error

    const allOrders = (data || []).map(publicAuthorPaymentOrder)

    const typeFilteredOrders = allOrders.filter((order) => {
      if (type === 'all') return true

      const items = Array.isArray(order.items) ? order.items : []
      const hasPdf = items.some((item) => String(item.product_type || '').toLowerCase() === 'pdf')
      const hasBook = items.some((item) => String(item.product_type || '').toLowerCase() === 'book')

      if (type === 'pdf') return hasPdf
      if (type === 'book') return hasBook

      return true
    })

    const searchFilteredOrders = q
      ? typeFilteredOrders.filter((order) => {
          const buyerProfile = order.buyer_profile || {}

          const searchText = [
            order.id,
            order.order_id,
            order.order_number,
            order.aba_transaction_id,
            order.buyer_name,
            order.buyer_phone,
            buyerProfile.name,
            buyerProfile.buyer_name,
            buyerProfile.phone_number,
            buyerProfile.buyer_phone,
            buyerProfile.delivery_address,
            ...(Array.isArray(order.items)
              ? order.items.map((item) => [
                  item.product_title,
                  item.title,
                  item.product_type,
                ].join(' '))
              : []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()

          return searchText.includes(q)
        })
      : typeFilteredOrders

    const total = searchFilteredOrders.length
    const from = (page - 1) * limit
    const to = from + limit
    const pagedOrders = searchFilteredOrders.slice(from, to)

    return res.status(200).json({
      ok: true,
      type,
      status,
      orders: pagedOrders,
      page,
      limit,
      total,
      shown: pagedOrders.length,
      total_pages: Math.max(Math.ceil(total / limit), 1),
      has_next: to < total,
      has_prev: page > 1,
    })
  } catch (error) {
    console.error('GET ADMIN AUTHOR STORE ORDERS ERROR:', error)
    return res.status(500).json({ ok: false, message: error.message || 'Failed to load Author Store orders' })
  }
}

export async function updateAdminAuthorStoreOrderStatus(req, res) {
  try {
    const orderId = String(req.params.orderId || '').trim()
    const status = String(req.body.status || '').trim().toLowerCase()
    const adminNote = req.body.admin_note || req.body.adminNote || null

    if (!orderId) {
      return res.status(400).json({ ok: false, message: 'Order ID is required' })
    }

    if (!AUTHOR_STORE_ADMIN_STATUSES.includes(status)) {
      return res.status(400).json({ ok: false, message: 'Invalid order status' })
    }

    const { data: previous, error: previousError } = await supabase
  .from('author_store_orders')
  .select('*, items:author_store_order_items(*)')
  .eq('order_id', orderId)
  .maybeSingle()

if (previousError) throw previousError

if (!previous) {
  return res.status(404).json({
    ok: false,
    message: 'Order not found',
  })
}

const note = String(adminNote || '').trim()

const transitionError = adminAuthorOrderTransitionError(
  previous,
  status,
  note,
  req.body.expected_updated_at
)

if (transitionError) {
  return res.status(409).json({
    ok: false,
    message: transitionError,
  })
}

const now = new Date().toISOString()

const updatePayload = {
  status,
  order_status: status,
  admin_note: note || null,
  updated_at: now,
}

if (status === 'confirmed') {
  updatePayload.payment_status = 'paid'
  updatePayload.confirmed_at = now
}

let updateQuery = supabase
  .from('author_store_orders')
  .update(updatePayload)
  .eq('order_id', orderId)

updateQuery = constrainAdminAuthorOrderUpdate(
  updateQuery,
  previous
)

const { data, error } = await updateQuery
  .select('*, items:author_store_order_items(*)')
  .maybeSingle()

if (error) throw error

if (!data) {
  return res.status(409).json({
    ok: false,
    message: 'Order changed during review. Refresh and verify bank records again.',
  })
}

    let pdfUnlockStatus = data.pdf_unlock_status || 'pending'
    let pdfUnlockedAt = data.pdf_unlocked_at || null
    let pdfUnlockCount = Number(data.pdf_unlock_count || 0)

    let telegramStatus = data.telegram_status || 'pending'
    let telegramSentAt = data.telegram_sent_at || null
    let telegramError = data.telegram_error || ''

    if (status === 'confirmed') {
      const confirmedOrder = await recalculateAuthorStoreConfirmedOrderIncome(data)
      const items = Array.isArray(confirmedOrder.items) ? confirmedOrder.items : []
      const hasPdf = items.some((item) => String(item.product_type || '').toLowerCase() === 'pdf')
      const hasBook = items.some((item) => String(item.product_type || '').toLowerCase() === 'book')

      if (hasPdf) {
        try {
          const pdfUnlocks = await unlockAuthorStorePdfDownloads(confirmedOrder)
          pdfUnlockStatus = pdfUnlocks.length ? 'unlocked' : 'failed'
          pdfUnlockedAt = pdfUnlocks.length ? now : null
          pdfUnlockCount = pdfUnlocks.length
        } catch (unlockError) {
          pdfUnlockStatus = 'failed'
          pdfUnlockedAt = null
          pdfUnlockCount = 0
        }
      } else {
        pdfUnlockStatus = 'not_pdf'
        pdfUnlockedAt = null
        pdfUnlockCount = 0
      }

      if (hasBook) {
        try {
          const telegramResult = await sendAuthorStoreBookOrderTelegram(confirmedOrder)
          if (telegramResult.sent) {
            telegramStatus = 'sent'
            telegramSentAt = now
            telegramError = ''
          } else if (telegramResult.reason === 'telegram_not_linked') {
            telegramStatus = 'not_linked'
            telegramSentAt = null
            telegramError = 'Author Telegram group is not linked.'
          } else {
            telegramStatus = 'failed'
            telegramSentAt = null
            telegramError = telegramResult.reason || 'Telegram was not sent.'
          }
        } catch (telegramSendError) {
          telegramStatus = 'failed'
          telegramSentAt = null
          telegramError = telegramSendError.message || 'Telegram send failed.'
        }
      } else {
        telegramStatus = 'not_book'
        telegramSentAt = null
        telegramError = ''
      }

      const { data: finalOrder, error: finalUpdateError } = await supabase
        .from('author_store_orders')
        .update({
          pdf_unlock_status: pdfUnlockStatus,
          pdf_unlocked_at: pdfUnlockedAt,
          pdf_unlock_count: pdfUnlockCount,
          telegram_status: telegramStatus,
          telegram_sent_at: telegramSentAt,
          telegram_error: telegramError,
          updated_at: new Date().toISOString(),
        })
        .eq('id', confirmedOrder.id)
        .select('*, items:author_store_order_items(*)')
        .single()

      if (finalUpdateError) throw finalUpdateError
      await createAuthorStorePaidNotificationsSafely(finalOrder)

      return res.status(200).json({
        ok: true,
        order: publicAuthorPaymentOrder(finalOrder),
      })
    }

    return res.status(200).json({
      ok: true,
      order: publicAuthorPaymentOrder(data),
    })
  } catch (error) {
    console.error('UPDATE ADMIN AUTHOR STORE ORDER STATUS ERROR:', error)
    return res.status(500).json({ ok: false, message: error.message || 'Failed to update Author Store order' })
  }
}
export async function resendAdminAuthorStoreOrderTelegram(req, res) {
  try {
    const orderId = String(req.params.orderId || '').trim()

    if (!orderId) {
      return res.status(400).json({ ok: false, message: 'Order ID is required' })
    }

    const { data: order, error } = await supabase
      .from('author_store_orders')
      .select('*, items:author_store_order_items(*)')
      .eq('order_id', orderId)
      .maybeSingle()

    if (error) throw error

    if (!order) {
      return res.status(404).json({ ok: false, message: 'Author Store order not found' })
    }

    const status = order.status || order.order_status

    if (status !== 'confirmed' && status !== 'preparing' && status !== 'shipped' && status !== 'completed') {
      return res.status(400).json({
        ok: false,
        message: 'Telegram can only be resent after the book order is approved.',
      })
    }

    const result = await sendAuthorStoreBookOrderTelegram(order)

    if (!result.sent) {
      return res.status(400).json({
        ok: false,
        message:
          result.reason === 'no_book_items'
            ? 'This order has no book items.'
            : result.reason === 'telegram_not_linked'
              ? 'Author Telegram group is not linked.'
              : 'Telegram was not sent.',
        telegram_result: result,
      })
    }

    return res.status(200).json({
      ok: true,
      message: 'Telegram notification resent.',
      telegram_result: result,
      order: publicAuthorPaymentOrder(order),
    })
  } catch (error) {
    console.error('RESEND ADMIN AUTHOR STORE ORDER TELEGRAM ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: error.message || 'Failed to resend Telegram notification',
    })
  }
}

export async function handleAuthorStoreAbaCallback(req, res) {
  try {
    const orderId = getCallbackOrderId(req.body)

    if (!orderId) return res.status(400).json({ ok: false, message: 'Missing order id' })

    const { data: order, error: orderError } = await supabase
      .from('author_store_orders')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle()

    if (orderError) throw orderError
    if (!order) return res.status(404).json({ ok: false, message: 'Author Store order not found' })

    await supabase.from('author_store_order_callbacks').insert({
      order_id: orderId,
      payload: req.body,
      status_detected: isApprovedCallback(req.body) ? 'approved' : 'not_approved',
    })

    if (!isApprovedCallback(req.body)) {
      await supabase
        .from('author_store_orders')
        .update({ callback_payload: req.body, updated_at: new Date().toISOString() })
        .eq('id', order.id)

      return res.status(200).json({ ok: true })
    }

    if (order.status !== 'waiting_payment') return res.status(200).json({ ok: true })

    const paymentVerified = await verifyAuthorStorePayWayPayment(order)
    if (!paymentVerified) {
      return res.status(503).json({ ok: false, message: 'ABA PayWay payment is not verified yet' })
    }

    const sellerClaim = await claimSellerVerifiedAba(supabase, order, { verified: paymentVerified })
    const { data: updatedOrder, error: updateError } = sellerClaim
      ? { data: sellerClaim, error: null }
      : await supabase
      .from('author_store_orders')
      .update({
        status: 'under_review',
        order_status: 'under_review',
        payment_status: 'paid',
        aba_transaction_id: req.body.transaction_id || req.body.tran_id || order.aba_transaction_id || null,
        callback_payload: req.body,
        paid_at: req.body.transaction_date ? new Date(req.body.transaction_date).toISOString() : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('status', 'waiting_payment')
      .select('*, items:author_store_order_items(*)')
      .single()

    if (updateError) throw updateError
    if (sellerClaim && sellerClaim.status !== 'under_review') return res.status(200).json({ ok: true })

    const callbackItems = Array.isArray(updatedOrder.items) ? updatedOrder.items : []
    const pdfItems = callbackItems.filter((item) => String(item.product_type || '').toLowerCase() === 'pdf')
    const pdfOnly = pdfItems.length > 0 && pdfItems.length === callbackItems.length
    let processedOrder = updatedOrder

    if (pdfItems.length) {
      const expected = new Set(pdfItems.map((item) => String(item.product_id)).filter(Boolean)).size
      try {
        const grants = await unlockAuthorStorePdfDownloads(updatedOrder)
        if (!expected || new Set(grants.map((grant) => String(grant.product_id))).size !== expected) {
          throw new Error('Some PDF purchase grants could not be created')
        }

        const now = new Date().toISOString()
        const unlockUpdate = {
          pdf_unlock_status: 'unlocked',
          pdf_unlocked_at: now,
          pdf_unlock_count: grants.length,
          updated_at: now,
        }

        if (pdfOnly) {
          unlockUpdate.status = 'confirmed'
          unlockUpdate.order_status = 'confirmed'
          unlockUpdate.confirmed_at = now
        }

        const { data: unlockedOrder, error: unlockError } = await supabase
          .from('author_store_orders')
          .update(unlockUpdate)
          .eq('id', updatedOrder.id)
          .eq('status', 'under_review')
          .select('*, items:author_store_order_items(*)')
          .single()

        if (unlockError) throw unlockError
        processedOrder = unlockedOrder
      } catch (pdfError) {
        console.error('AUTHOR STORE PDF CALLBACK UNLOCK ERROR:', pdfError)
        await supabase
          .from('author_store_orders')
          .update({ pdf_unlock_status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', updatedOrder.id)
          .eq('status', 'under_review')

        if (pdfOnly) return res.status(200).json({ ok: true, pdf_unlock_status: 'failed' })
      }
    }

    await createAuthorStorePaidNotificationsSafely(processedOrder)

    if (pdfOnly) {
      try {
        await sendAuthorStorePdfCompletedReports(processedOrder)
      } catch (reportError) {
        console.error('AUTHOR PDF COMPLETED TELEGRAM REPORT ERROR:', reportError)
      }
      return res.status(200).json({ ok: true })
    }

    await deductAuthorStoreOrderStock(processedOrder)

try {
  await sendAuthorStoreAdminOrderReviewAlert(updatedOrder)
} catch (notifyError) {
  console.error('AUTHOR STORE ADMIN REVIEW ALERT FAILED:', {
    order_id: updatedOrder.order_id,
    error: notifyError.message,
  })
}

return res.status(200).json({ ok: true })
  } catch (error) {
    console.error('AUTHOR STORE ABA CALLBACK ERROR:', error)
    return res.status(500).json({ ok: false, message: error.message || 'Failed to process Author Store ABA callback' })
  }
}

const DEFAULT_AUTHOR_STORE_CATEGORIES = [
  'New Books',
  'PDF Books',
  'Pre-order',
  'Best Seller',
  'Second Hand',
  'Author Picks',
  'Sold out',
]

function publicCategory(category) {
  return {
    id: category.id,
    author_page_id: category.author_page_id,
    user_id: category.user_id,
    name: category.name || '',
    sort_order: Number(category.sort_order || 0),
    is_default: Boolean(category.is_default),
    is_hidden: Boolean(category.is_hidden),
    created_at: category.created_at,
    updated_at: category.updated_at,
  }
}

async function ensureDefaultAuthorStoreCategories(authorPage, userId) {
  const { count, error: countError } = await supabase
    .from('author_store_categories')
    .select('id', { count: 'exact', head: true })
    .eq('author_page_id', authorPage.id)

  if (countError) throw countError

  if (Number(count || 0) > 0) return

  const rows = DEFAULT_AUTHOR_STORE_CATEGORIES.map((name, index) => ({
    author_page_id: authorPage.id,
    user_id: userId,
    name,
    sort_order: index,
    is_default: true,
    updated_at: new Date().toISOString(),
  }))

  const { error } = await supabase
    .from('author_store_categories')
    .insert(rows)

  if (error) throw error
}

export async function getMyAuthorStoreCategories(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    await ensureDefaultAuthorStoreCategories(authorPage, userId)

    const { data, error } = await supabase
      .from('author_store_categories')
      .select('*')
      .eq('author_page_id', authorPage.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })

    if (error) throw error

    return res.status(200).json({
      ok: true,
      categories: (data || []).map(publicCategory),
    })
  } catch (error) {
    console.error('GET MY AUTHOR STORE CATEGORIES ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to load store categories', error: error.message })
  }
}

export async function createMyAuthorStoreCategory(req, res) {
  try {
    const userId = req.user?.user_id
    const name = cleanText(req.body.name)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!name) {
      return res.status(400).json({ ok: false, message: 'Category name is required' })
    }

    if (name.length > 40) {
      return res.status(400).json({ ok: false, message: 'Category name is too long' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data: existing, error: existingError } = await supabase
      .from('author_store_categories')
      .select('id')
      .eq('author_page_id', authorPage.id)
      .ilike('name', name)
      .maybeSingle()

    if (existingError) throw existingError

    if (existing) {
      return res.status(409).json({ ok: false, message: 'Category already exists' })
    }

    const { count: customCount, error: customCountError } = await supabase
  .from('author_store_categories')
  .select('id', { count: 'exact', head: true })
  .eq('author_page_id', authorPage.id)
  .eq('is_default', false)

if (customCountError) throw customCountError

if (Number(customCount || 0) >= 5) {
  return res.status(400).json({ ok: false, message: 'You can create up to 5 custom categories only.' })
}


const { data: lastCategory, error: lastError } = await supabase
  .from('author_store_categories')
  .select('sort_order')
  .eq('author_page_id', authorPage.id)
  .order('sort_order', { ascending: false })
  .limit(1)
  .maybeSingle()
    
    if (lastError) throw lastError

    const nextSortOrder = Number(lastCategory?.sort_order || 0) + 1

    const { data, error } = await supabase
      .from('author_store_categories')
      .insert({
        author_page_id: authorPage.id,
        user_id: userId,
        name,
        sort_order: nextSortOrder,
        is_default: false,
        is_hidden: false,
        updated_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (error) throw error

    return res.status(201).json({
      ok: true,
      message: 'Category created',
      category: publicCategory(data),
    })
  } catch (error) {
    console.error('CREATE MY AUTHOR STORE CATEGORY ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to create store category', error: error.message })
  }
}

export async function updateMyAuthorStoreCategory(req, res) {
  try {
    const userId = req.user?.user_id
    const categoryId = req.params.categoryId
    const name = cleanText(req.body.name)
    const isHidden = typeof req.body.is_hidden === 'boolean'
      ? req.body.is_hidden
      : typeof req.body.isHidden === 'boolean'
        ? req.body.isHidden
        : null

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!categoryId) {
      return res.status(400).json({ ok: false, message: 'Category ID is required' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data: currentCategory, error: currentError } = await supabase
  .from('author_store_categories')
  .select('name, is_default')
      .eq('id', categoryId)
      .eq('author_page_id', authorPage.id)
      .eq('user_id', userId)
      .maybeSingle()

    if (currentError) throw currentError

    if (!currentCategory) {
      return res.status(404).json({ ok: false, message: 'Category not found' })
    }

    const isSoldOutSystem = currentCategory.name === 'Sold out'

    if (isSoldOutSystem && name && name !== 'Sold out') {
      return res.status(403).json({ ok: false, message: 'Sold out category cannot be renamed' })
    }

    const updates = {
      updated_at: new Date().toISOString(),
    }

    if (!isSoldOutSystem && name) {
      if (name.length > 40) {
        return res.status(400).json({ ok: false, message: 'Category name is too long' })
      }

      const { data: existing, error: existingError } = await supabase
        .from('author_store_categories')
        .select('id')
        .eq('author_page_id', authorPage.id)
        .ilike('name', name)
        .neq('id', categoryId)
        .maybeSingle()

      if (existingError) throw existingError

      if (existing) {
        return res.status(409).json({ ok: false, message: 'Category already exists' })
      }

      updates.name = name
    }

    if (isHidden !== null) {
      updates.is_hidden = isHidden
    }

    const { data, error } = await supabase
      .from('author_store_categories')
      .update(updates)
      .eq('id', categoryId)
      .eq('author_page_id', authorPage.id)
      .eq('user_id', userId)
      .select()
      .maybeSingle()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Category updated',
      category: publicCategory(data),
    })
  } catch (error) {
    console.error('UPDATE MY AUTHOR STORE CATEGORY ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to update store category', error: error.message })
  }
}

export async function deleteMyAuthorStoreCategory(req, res) {
  try {
    const userId = req.user?.user_id
    const categoryId = req.params.categoryId

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!categoryId) {
      return res.status(400).json({ ok: false, message: 'Category ID is required' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    const { data: currentCategory, error: currentError } = await supabase
  .from('author_store_categories')
  .select('name')
  .eq('id', categoryId)
  .eq('author_page_id', authorPage.id)
  .eq('user_id', userId)
  .maybeSingle()

if (currentError) throw currentError

if (!currentCategory) {
  return res.status(404).json({ ok: false, message: 'Category not found' })
}

if (currentCategory.is_default) {
  return res.status(403).json({ ok: false, message: 'System category cannot be deleted' })
}
    const { data, error } = await supabase
      .from('author_store_categories')
      .delete()
      .eq('id', categoryId)
      .eq('author_page_id', authorPage.id)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()

    if (error) throw error

    if (!data) {
      return res.status(404).json({ ok: false, message: 'Category not found' })
    }

    return res.status(200).json({
      ok: true,
      message: 'Category deleted',
      category_id: categoryId,
    })
  } catch (error) {
    console.error('DELETE MY AUTHOR STORE CATEGORY ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to delete store category', error: error.message })
  }
}

export async function reorderMyAuthorStoreCategories(req, res) {
  try {
    const userId = req.user?.user_id
    const categoryIds = Array.isArray(req.body.category_ids)
      ? req.body.category_ids
      : Array.isArray(req.body.categoryIds)
        ? req.body.categoryIds
        : []

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!categoryIds.length) {
      return res.status(400).json({ ok: false, message: 'Category order is required' })
    }

    const authorPage = await getMyAuthorPage(userId)

    if (!authorPage) {
      return res.status(403).json({ ok: false, message: 'Please create an author page first' })
    }

    for (let index = 0; index < categoryIds.length; index += 1) {
      const { error } = await supabase
        .from('author_store_categories')
        .update({
          sort_order: index,
          updated_at: new Date().toISOString(),
        })
        .eq('id', categoryIds[index])
        .eq('author_page_id', authorPage.id)
        .eq('user_id', userId)

      if (error) throw error
    }

    const { data, error } = await supabase
      .from('author_store_categories')
      .select('*')
      .eq('author_page_id', authorPage.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Categories reordered',
      categories: (data || []).map(publicCategory),
    })
  } catch (error) {
    console.error('REORDER MY AUTHOR STORE CATEGORIES ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Failed to reorder store categories', error: error.message })
  }
}


// BINANCE PDF: separate checkout from the ABA callback. Financial side-effects
// are exclusively in the atomic Supabase RPC (Step 15 SQL migration).
const BINANCE_PDF_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BINANCE_PDF_QR = '/api/purchase/binance/receiver/qr'

function publicBinancePdfCheckout(row, paidOrder = null, receiverVerified = false) {
  const expires = Date.parse(row.expires_at || '')
  const ready = row.status === 'waiting_payment' && expires > Date.now() && receiverVerified
  const meta = row.purchase_snapshot || {}
  return {
    id: row.id,
    order_id: meta.author_order_number || '',
    author_order_id: meta.author_order_id || '',
    purchase_kind: 'pdf',
    status: row.status,
    payment_status: paidOrder?.payment_status || (row.status === 'fulfilled' ? 'paid' : 'pending'),
    pdf_unlock_status: paidOrder?.pdf_unlock_status || (row.status === 'fulfilled' ? 'unlocked' : 'pending'),
    amount_usdt: String(row.amount_usdt),
    price_usd: String(row.payable_usd),
    fee_usdt: String(row.binance_fee_usdt),
    bonus_vouchers: Number(row.bonus_vouchers),
    checkout_ready: ready,
    receiver: ready ? { uid: row.receiver_uid, name: row.receiver_name } : null,
    qr_path: ready ? BINANCE_PDF_QR : null,
    created_at: row.created_at,
    expires_at: row.expires_at,
    fulfilled_at: row.fulfilled_at || null,
  }
}

function publicBinancePdfError(res, err) {
  const code = String(err?.code || err?.message || '')
const duplicateMessage = String(err?.message || '')

if (
  code === '23505' &&
  /PDF_ALREADY_PURCHASED|PDF_EXISTING_ORDER/.test(duplicateMessage)
) {
  return res.status(409).json({
    ok: false,
    code: duplicateMessage.includes('PDF_ALREADY_PURCHASED')
      ? 'PDF_ALREADY_PURCHASED'
      : 'PDF_PAYMENT_PENDING',
    message: 'This PDF already has a purchase or existing payment. Do not pay again.',
  })
}

  if (err?.statusCode === 409 && ['SMART_PDF_PROMOTION_INVALID', 'AUTHOR_STORE_PROMOTION_CHANGED'].includes(String(err?.code || ''))) {
    return res.status(409).json({ ok: false, code: String(err.code), message: String(err.message || 'PDF promotion has changed.') })
  }

  if (code.includes('BINANCE_PDF_ACTIVE') || code.includes('duplicate key value')) {
    return res.status(409).json({ ok: false, code: 'BINANCE_ACTIVE_CHECKOUT', message: 'A Binance checkout is already active. Complete or ask Admin to review it first.' })
  }
  if (code.includes('PAYER_UID_NOT_UNIQUE')) {
    return res.status(409).json({ ok: false, code: 'BINANCE_PROFILE_REQUIRED', message: 'Save your unique Binance UID before purchasing.' })
  }
  console.error('AUTHOR BINANCE PDF PAYMENT ERROR:', String(err?.message || err).slice(0, 200))
  return res.status(503).json({ ok: false, code: 'BINANCE_PDF_UNAVAILABLE', message: 'Verified Binance PDF checkout unavailable.' })
}

export async function createAuthorStoreBinancePdfCheckout(req, res) {
  res.set('Cache-Control', 'private, no-store')
  try {
    const userId = getUserId(req)
    if (!userId) return res.status(401).json({ ok: false, message: 'Please sign in.' })
    const { getVerifiedBinanceReceiver } = await import('../services/binanceReceiverGuard.service.js')
    const receiver = await getVerifiedBinanceReceiver()
    if (!/^\d{5,20}$/.test(String(receiver.uid || '')) || !receiver.qrBytes?.length) {
      throw new Error('Invalid Binance receiver')
    }
    const { data: payer, error: profileErr } = await supabase
      .from('reader_binance_payment_profiles')
      .select('binance_uid')
      .eq('user_id', userId)
      .maybeSingle()
    if (profileErr) throw profileErr
    if (!/^\d{5,20}$/.test(String(payer?.binance_uid || ''))) {
      return res.status(409).json({ ok: false, code: 'BINANCE_PROFILE_REQUIRED', message: 'Save your Binance Name and UID first.' })
    }
    const { count: duplicates, error: duplicatesError } = await supabase
      .from('reader_binance_payment_profiles')
      .select('user_id', { count: 'exact', head: true })
      .eq('binance_uid', payer.binance_uid)
    if (duplicatesError) throw duplicatesError
    if (duplicates !== 1) return res.status(409).json({ ok: false, code: 'BINANCE_UID_NOT_UNIQUE', message: 'Binance UID is not unique.' })

    const built = await buildAuthorStoreOrderItems(req.body?.items)
    let orderItems = await applyDiscoverAuthorStoreCheckoutPrices(req.body?.items, built.orderItems, { readerId: userId })
    if (!orderItems.length || !orderItems.every(i => String(i.product_type || '').toLowerCase() === 'pdf')) {
      return res.status(400).json({ ok: false, code: 'PDF_ONLY', message: 'Binance PDF checkout only accepts digital PDF books.' })
    }
    const usage = await getAuthorStorePromoUsedQuantities(built.authorPageId)
    orderItems = applyAuthorStorePromoIncome(orderItems, usage)
    const subtotal = Number(orderItems.reduce((sum, i) => sum + Number(i.total_usd || 0), 0).toFixed(2))
    if (!Number.isFinite(subtotal) || subtotal < 0.01 || subtotal > 100000) {
      return res.status(400).json({ ok: false, message: 'Invalid PDF subtotal.' })
    }
    const income = sumAuthorStoreIncomeItems(orderItems)
    const signature = createAuthorCartSignature(orderItems, null, built.authorPageId)
    const { data: activeOrder, error: activeError } = await supabase
      .from('shadow_binance_purchase_orders')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['waiting_payment', 'pending_review'])
      .order('created_at', { ascending: false })
      .limit(1).maybeSingle()
    if (activeError) throw activeError
    if (activeOrder) {
      const same = activeOrder.purchase_kind === 'pdf'
        && activeOrder.purchase_snapshot?.cart_signature === signature
        && Number(activeOrder.payable_usd) === subtotal
      if (!same) return res.status(409).json({ ok: false, code: 'BINANCE_ACTIVE_CHECKOUT', message: 'Complete the current Binance order first.' })
      const hash = crypto.createHash('sha256').update(receiver.qrBytes).digest('hex')
      const validReceiver = activeOrder.receiver_uid === receiver.uid && activeOrder.receiver_name === receiver.name
        && activeOrder.receiver_qr_sha256 === hash
      return res.json({ ok: true, reused: true, order: publicBinancePdfCheckout(activeOrder, null, validReceiver) })
    }

    const user = await getUserProfile(userId)
    const readerProfile = await getBuyerProfileForAuthorStore(userId)
    const result = await supabase.rpc('create_shadow_binance_pdf_checkout_v1', {
      p: {
        user_id: userId,
        author_page_id: built.authorPageId,
        order_public_id: createAuthorStorePaymentOrderId(),
        cart_signature: signature,
        items: orderItems,
        subtotal_usd: subtotal,
        platform_fee_usd: income.platform_fee_usd,
        author_income_usd: income.author_income_usd,
        checkout_attribution: await attachSellerPdfCheckoutFundingSnapshot(
          buildAuthorStoreCheckoutAttribution(orderItems), orderItems,
          { authorPageId: built.authorPageId, resolveShare: getSellerPdfAuthorShareSnapshot }
        ),
        buyer_name: user?.name || user?.username || '',
        buyer_email: user?.email || '',
        buyer_profile: {
          name: user?.name || user?.username || '',
          phone_number: readerProfile?.phone_number || '',
          telegram_username: readerProfile?.telegram_username || '',
          facebook_link: readerProfile?.facebook_link || '',
        },
        receiver_uid: receiver.uid,
        receiver_name: receiver.name,
        receiver_qr_sha256: crypto.createHash('sha256').update(receiver.qrBytes).digest('hex'),
      },
    })
    if (result.error) throw result.error
    if (result.data?.ok !== true || !BINANCE_PDF_ID.test(String(result.data?.purchase_id || ''))) {
      throw new Error('BINANCE_PDF_INVALID_RPC_RESULT')
    }
    const { data: created, error: readError } = await supabase
      .from('shadow_binance_purchase_orders').select('*')
      .eq('id', result.data.purchase_id).eq('user_id', userId).single()
    if (readError) throw readError
    return res.status(201).json({ ok: true, reused: false, order: publicBinancePdfCheckout(created, null, true) })
  } catch (err) { return publicBinancePdfError(res, err) }
}

export async function getAuthorStoreBinancePdfCheckout(req, res) {
  res.set('Cache-Control', 'private, no-store')
  try {
    const userId = getUserId(req)
    if (!userId) return res.status(401).json({ ok: false })
    const id = String(req.params.purchaseId || '')
    if (!BINANCE_PDF_ID.test(id)) return res.status(400).json({ ok: false, code: 'INVALID_ID' })
    const { data: row, error } = await supabase
      .from('shadow_binance_purchase_orders').select('*')
      .eq('id', id).eq('user_id', userId).eq('purchase_kind', 'pdf').maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ ok: false, code: 'NOT_FOUND' })
    const { data: authorOrder, error: authorErr } = await supabase
      .from('author_store_orders').select('id,payment_status,pdf_unlock_status')
      .eq('id', row.purchase_snapshot?.author_order_id).eq('buyer_id', userId).maybeSingle()
    if (authorErr) throw authorErr
    if (!authorOrder) throw new Error('BINANCE_PDF_AUTHOR_ORDER_NOT_FOUND')
    let verified = false
    if (row.status === 'waiting_payment' && Date.parse(row.expires_at) > Date.now()) {
      try {
        const { getVerifiedBinanceReceiver } = await import('../services/binanceReceiverGuard.service.js')
        const receiver = await getVerifiedBinanceReceiver()
        verified = receiver.uid === row.receiver_uid && receiver.name === row.receiver_name
          && crypto.createHash('sha256').update(receiver.qrBytes).digest('hex') === row.receiver_qr_sha256
      } catch { /* receiver outage: status still readable but QR is hidden */ }
    }
    return res.json({ ok: true, order: publicBinancePdfCheckout(row, authorOrder, verified) })
  } catch (err) { return publicBinancePdfError(res, err) }
}

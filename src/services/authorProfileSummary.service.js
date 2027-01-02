import { supabase } from '../config/supabase.js'

const CAMBODIA_OFFSET_MS = 7 * 60 * 60 * 1000
const AUTHOR_INCOME_SOURCE_TYPES = [
  'diamond_unlock',
  'diamond_gift',
]
const pendingSummaries = new Map()
const MAX_PENDING_SUMMARIES = 256

function numberValue(value) {
  const number = Number(value || 0)
  return Number.isFinite(number) ? number : 0
}

function getCambodiaBoundaries(date = new Date()) {
  const cambodiaDate = new Date(date.getTime() + CAMBODIA_OFFSET_MS)
  const year = cambodiaDate.getUTCFullYear()
  const month = cambodiaDate.getUTCMonth()
  const day = cambodiaDate.getUTCDate()

  return {
    todayStartIso: new Date(Date.UTC(year, month, day) - CAMBODIA_OFFSET_MS).toISOString(),
    monthStartIso: new Date(Date.UTC(year, month, 1) - CAMBODIA_OFFSET_MS).toISOString(),
  }
}

// No durable caching of earnings or gifts: share only overlapping identical
// queries, preserving fresh results after each completed request.
async function readDiamondIncome({ authorId, todayStartIso, monthStartIso, includeMonthUsd, db }) {
  const query = db
    .from('author_earnings')
    .select(includeMonthUsd
      ? 'created_at,author_earned_diamonds,author_net_payout_usd'
      : 'author_earned_diamonds')
    .eq('author_id', authorId)
    .eq('currency', 'diamond')
    .in('source_type', AUTHOR_INCOME_SOURCE_TYPES)
    .neq('earning_status', 'void')
    .gte('created_at', includeMonthUsd ? monthStartIso : todayStartIso)

  const { data, error } = await query
  if (error) throw error

  const todayStart = Date.parse(todayStartIso)
  let todayDiamonds = 0
  let thisMonthUsd = 0
  for (const item of data || []) {
    if (!includeMonthUsd || Date.parse(item?.created_at) >= todayStart) {
      todayDiamonds += numberValue(item?.author_earned_diamonds)
    }
    if (includeMonthUsd) thisMonthUsd += numberValue(item?.author_net_payout_usd)
  }
  return { todayDiamonds, thisMonthUsd }
}

function giftQuantity(metadata) {
  if (!metadata) return 1
  if (typeof metadata === 'string') {
    try { return Math.max(1, numberValue(JSON.parse(metadata)?.quantity)) }
    catch { return 1 }
  }
  return Math.max(1, numberValue(metadata.quantity))
}

async function getMonthlyGiftCount(authorId, monthStartIso, db) {
  const { data, error } = await db
    .from('author_story_notifications')
    .select('metadata')
    .eq('author_id', authorId)
    .eq('type', 'gift')
    .gte('created_at', monthStartIso)
  if (error) throw error
  return (data || []).reduce((total, item) => total + giftQuantity(item.metadata), 0)
}

export async function getAuthorProfileSummary(
  authorId,
  { includeMonthUsd = true, db = supabase, now = () => new Date() } = {}
) {
  const { todayStartIso, monthStartIso } = getCambodiaBoundaries(now())
  const key = db === supabase
    ? JSON.stringify([authorId, includeMonthUsd, todayStartIso, monthStartIso])
    : null
  if (key && pendingSummaries.has(key)) return pendingSummaries.get(key)

  const request = (async () => {
    const [income, monthlyGifts] = await Promise.all([
      readDiamondIncome({ authorId, todayStartIso, monthStartIso, includeMonthUsd, db }),
      getMonthlyGiftCount(authorId, monthStartIso, db),
    ])
    return {
      today_diamonds: income.todayDiamonds,
      this_month_usd: income.thisMonthUsd,
      monthly_gifts: monthlyGifts,
    }
  })()

  if (key && pendingSummaries.size < MAX_PENDING_SUMMARIES) {
    pendingSummaries.set(key, request)
    request.finally(() => {
      if (pendingSummaries.get(key) === request) pendingSummaries.delete(key)
    }).catch(() => {})
  }
  return request
}

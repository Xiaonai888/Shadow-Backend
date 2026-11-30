import { supabase } from '../config/supabase.js'

function boundary(value, end = false) {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string' || value.length > 40) throw new Error('Invalid date range')
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  if (!dateOnly && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error('Invalid date range')
  const day = value.slice(0, 10)
  const check = new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== day) throw new Error('Invalid date range')
  const date = new Date(dateOnly ? `${value}T00:00:00+07:00` : value)
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date range')
  if (dateOnly && end) date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString()
}

export async function getAdminAutoPostIncome(req, res) {
  res.set('Cache-Control', 'private, no-store')
  let args
  try {
    const { from, to, product = 'premium', q = '', page = '1', view = 'detail' } = req.query || {}
    const start = boundary(from)
    const end = boundary(to, true)
    if (start && end && start >= end) throw new Error('Invalid date range')
    if (!['premium', 'credits'].includes(product) || typeof q !== 'string' || q.length > 128 || !['summary', 'detail'].includes(view) || typeof page !== 'string' || !/^\d{1,6}$/.test(page) || Number(page) < 1 || Number(page) > 100000) throw new Error('Invalid income filter')
    args = { p_from: start, p_to: end, p_product: product, p_q: q.trim(), p_page: Number(page), p_summary_only: view === 'summary' }
  } catch (error) {
    return res.status(400).json({ ok: false, message: error.message })
  }
  try {
    const { data, error } = await supabase.rpc('get_admin_auto_post_income_v1', args)
    if (error) throw error
    if (data?.state === 'invalid') return res.status(400).json({ ok: false, message: 'Invalid income filter' })
    const fields = ['purchases', 'diamonds', 'premium_purchases', 'premium_diamonds', 'credit_purchases', 'credit_diamonds']
    if (data?.state !== 'ok' || !fields.every(key => Number.isSafeInteger(data.summary?.[key]) && data.summary[key] >= 0) || !Array.isArray(data.items) || data.items.length > 10 || !Number.isSafeInteger(data.total) || data.total < 0 || data.page !== args.p_page || data.page_size !== 10) throw new Error('Invalid income response')
    const { state, ...payload } = data
    return res.json({ ok: true, ...payload })
  } catch (error) {
    console.error('ADMIN_AUTO_POST_INCOME_ERROR', String(error?.code || error?.message || 'UNKNOWN').slice(0, 100))
    return res.status(503).json({ ok: false, message: 'Unable to load Auto Post income' })
  }
}

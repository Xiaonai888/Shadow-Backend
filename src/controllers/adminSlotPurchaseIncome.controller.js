import { supabase } from '../config/supabase.js'

const products = ['character', 'family', 'member']
function boundary(value, end = false) {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string' || value.length > 40) throw new Error('Invalid date range')
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  if (!dateOnly && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error('Invalid date range')
  const day = value.slice(0, 10), check = new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== day) throw new Error('Invalid date range')
  const date = new Date(dateOnly ? `${value}T00:00:00+07:00` : value)
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date range')
  if (dateOnly && end) date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString()
}
export function parseSlotIncomeQuery(query = {}) {
  const { from, to, product = 'character', q = '', page = '1', view = 'detail' } = query
  const start = boundary(from), end = boundary(to, true)
  if (start && end && start >= end) throw new Error('Invalid date range')
  if (!products.includes(product) || typeof q !== 'string' || q.length > 128 || !['summary','detail'].includes(view) || typeof page !== 'string' || !/^\d{1,6}$/.test(page) || Number(page)<1 || Number(page)>100000) throw new Error('Invalid income filter')
  return { p_from:start,p_to:end,p_product:product,p_q:q.trim(),p_page:Number(page),p_summary_only:view==='summary' }
}
const nonnegative = value => Number.isSafeInteger(value) && value >= 0
const fields = ['purchases','slots','diamonds']
export function validSlotIncome(data,args) {
  const s=data?.summary
  if (data?.state!=='ok' || !fields.every(k=>nonnegative(s?.[k])) || !products.every(p=>fields.every(k=>nonnegative(s.products?.[p]?.[k])))) return false
  if (!fields.every(k=>products.reduce((n,p)=>n+s.products[p][k],0)===s[k])) return false
  if (!Array.isArray(data.items)||data.items.length>10||!nonnegative(data.total)||data.page!==args.p_page||data.page_size!==10) return false
  if (args.p_summary_only) return data.total===0&&data.items.length===0
  return data.items.length===Math.min(10,Math.max(0,data.total-(args.p_page-1)*10)) && data.items.every(r=>r&&r.product===args.p_product&&typeof r.id==='string'&&Number.isSafeInteger(r.quantity)&&r.quantity>0&&nonnegative(r.unit_price_diamonds)&&nonnegative(r.diamonds)&&r.diamonds===r.quantity*r.unit_price_diamonds&&nonnegative(r.balance_before)&&nonnegative(r.balance_after)&&r.balance_before-r.balance_after===r.diamonds)
}
export async function getAdminSlotPurchaseIncome(req,res) {
  res.set('Cache-Control','private, no-store')
  let args
  try { args=parseSlotIncomeQuery(req.query) }
  catch(error) { return res.status(400).json({ok:false,message:error.message}) }
  try {
    const {data,error}=await supabase.rpc('get_admin_slot_purchase_income_v1',args)
    if(error)throw error
    if(data?.state==='invalid')return res.status(400).json({ok:false,message:'Invalid income filter'})
    if(!validSlotIncome(data,args))throw new Error('Invalid slot income response')
    const {state,...payload}=data
    return res.json({ok:true,...payload})
  } catch(error) {
    console.error('ADMIN_SLOT_PURCHASE_INCOME_ERROR',String(error?.code||error?.message||'UNKNOWN').slice(0,100))
    return res.status(503).json({ok:false,message:'Unable to load Slot Purchase income'})
  }
}

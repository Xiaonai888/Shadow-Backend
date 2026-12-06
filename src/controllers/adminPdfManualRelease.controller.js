import { supabase } from '../config/supabase.js'
import { verifyAdminPasskeyPin } from '../services/adminPasskeyPin.service.js'
import { createAuthorStorePaidNotificationsSafely } from '../services/authorStorePageNotifications.service.js'
import { sendAuthorStorePdfCompletedReports } from './authorStore.controller.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const allowed = req => ['owner','admin'].includes(String(req.admin?.role || '').toLowerCase())
const clean = value => String(value ?? '').trim()
const noStore = res => res.set('Cache-Control','private, no-store')
function fail(res, status, message) { return res.status(status).json({ ok:false, message }) }

export async function searchAdminManualPdfProducts(req,res) {
  if (!allowed(req)) return fail(res,403,'Owner or Admin account required')
  const buyerId = clean(req.query.buyer_id)
  const q = clean(req.query.q).replace(/[,()%*;"\\:_]/g,' ').trim()
  if (!UUID.test(buyerId) || q.length < 2 || q.length > 80) return fail(res,400,'Select a reader and enter at least two search characters')
  const page = Math.min(10000, Math.max(1, Number.parseInt(req.query.page,10) || 1))
  const start = (page-1)*10
  try {
    const [buyer,authors] = await Promise.all([
      supabase.from('users').select('id').eq('id',buyerId).maybeSingle(),
      supabase.from('author_pages').select('id').or(`page_name.ilike.%${q}%,page_username.ilike.%${q}%`).limit(30),
    ])
    if (buyer.error || authors.error) throw buyer.error || authors.error
    if (!buyer.data) return fail(res,404,'Reader not found')
    const ids = (authors.data || []).map(x=>x.id)
    const filters = [`title.ilike.%${q}%`]
    if (ids.length) filters.push(`author_page_id.in.(${ids.join(',')})`)
    const {data,error} = await supabase.from('author_store_products')
      .select('id,title,author_page_id,cover_url,sale_price,original_price,status,pdf_storage_key,pdf_file_url')
      .eq('product_type','pdf').or(filters.join(',')).or('and(pdf_storage_key.not.is.null,pdf_storage_key.neq.""),and(pdf_file_url.not.is.null,pdf_file_url.neq."")').order('title').order('id').range(start,start+10)
    if (error) throw error
    const products = (data || []).slice(0,10).filter(p=>p.pdf_storage_key || p.pdf_file_url)
    const productIds = products.map(p=>p.id)
    const pageIds = [...new Set(products.map(p=>p.author_page_id).filter(Boolean))]
    const [pages,grants] = await Promise.all([
      pageIds.length ? supabase.from('author_pages').select('id,page_name,page_username').in('id',pageIds) : {data:[]},
      productIds.length ? supabase.from('author_store_reader_downloads').select('product_id').eq('buyer_id',buyerId).in('product_id',productIds) : {data:[]},
    ])
    if (pages.error || grants.error) throw pages.error || grants.error
    const pageMap = new Map((pages.data || []).map(p=>[p.id,p]))
    const owned = new Set((grants.data || []).map(p=>p.product_id))
    noStore(res)
    return res.json({ok:true,page,limit:10,has_next:(data || []).length>10 && page<10000,has_prev:page>1,items:products.map(p=>({id:p.id,author_page_id:p.author_page_id,title:p.title,cover_url:p.cover_url,author_name:pageMap.get(p.author_page_id)?.page_name || '',author_username:pageMap.get(p.author_page_id)?.page_username || '',price_usd:Number(p.sale_price || p.original_price || 0),status:p.status,owned:owned.has(p.id)}))})
  } catch(error) { console.error('ADMIN MANUAL PDF SEARCH:',error.message); return fail(res,503,'PDF search unavailable') }
}

export async function confirmAdminManualPdfRelease(req,res) {
  if (!allowed(req)) return fail(res,403,'Owner or Admin account required')
  const admin = {id:clean(req.admin?.admin_id || req.admin?.id || req.admin?.email),email:clean(req.admin?.email).toLowerCase()}
  const b = req.body || {}
  const buyerId=clean(b.buyer_id),productId=clean(b.product_id),reference=clean(b.reference),reason=clean(b.reason),pin=clean(b.passkey)
  const batch = b.product_ids !== undefined
  const productIds = batch && Array.isArray(b.product_ids) && b.product_ids.length<=10 ? b.product_ids.map(x=>typeof x==='string'?x.trim().toLowerCase():'') : batch ? [] : [productId]
  const validProducts = productIds.length>=1 && productIds.length<=10 && productIds.every(x=>UUID.test(x)) && new Set(productIds).size===productIds.length && (!batch || !b.product_id)
  const amount=Number(b.verified_amount_usd),paidAt=new Date(clean(b.bank_paid_at))
  if (!admin.id || !admin.email || !UUID.test(buyerId) || !validProducts || b.bank_verified!==true || b.confirm_recipient!==true || !/^[A-Za-z0-9][A-Za-z0-9._/-]{5,99}$/.test(reference) || !Number.isFinite(amount) || amount<=0 || amount>100000 || Math.abs(amount*100-Math.round(amount*100))>1e-7 || !Number.isFinite(paidAt.getTime()) || paidAt.getTime()>Date.now()+300000 || reason.length<12 || reason.length>500 || !/^\d{6}$/.test(pin)) return fail(res,400,'Check recipient, PDF, payment details, detailed reason and six-digit Passkey')
  try {
    const verified = await verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:`pdf_manual_release:${buyerId}:${batch ? "batch" : productId}`})
    if (!verified.ok) return fail(res,verified.status || 403,verified.message || 'Admin Passkey verification failed')
    const {data,error}=await supabase.rpc(batch ? 'admin_pdf_manual_release_v3' : 'admin_pdf_manual_release_v2',{p_buyer_id:buyerId,...(batch ? {p_product_ids:productIds} : {p_product_id:productId}),p_reference:reference,p_amount:amount,p_paid_at:paidAt.toISOString(),p_admin_id:admin.id,p_admin_email:admin.email,p_reason:reason})
    if (error) {
      if (error.code==='PGRST202') return fail(res,503,'Install Manual PDF Release SQL first')
      if (error.code==='23505') return fail(res,409,'Duplicate bank reference or PDF access; no new payment was created')
      if (error.code==='P0001') return fail(res,409,clean(error.message).slice(0,240))
      console.error('ADMIN MANUAL PDF RPC:',error.code,error.message); return fail(res,503,'Manual release could not be confirmed; check Order Recovery before retrying')
    }
    // Financial transaction has committed. Report errors must not undo the successful purchase.
    let reportWarning=false
    try {
      const order=await supabase.from('author_store_orders').select('*,items:author_store_order_items(*)').eq('id',data.order_row_id).single()
      if (order.error) throw order.error
      await createAuthorStorePaidNotificationsSafely(order.data)
      await sendAuthorStorePdfCompletedReports(order.data)
    } catch(error) { reportWarning=true; console.error('ADMIN MANUAL PDF REPORT:',error.message) }
    noStore(res)
    return res.json({...data,report_warning:reportWarning})
  } catch(error) { console.error('ADMIN MANUAL PDF RELEASE:',error.message); return fail(res,503,'Manual release unavailable; check Order Recovery before retrying') }
}

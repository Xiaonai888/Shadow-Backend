import { supabase } from '../config/supabase.js'
import { verifyAdminPasskeyPin } from '../services/adminPasskeyPin.service.js'
import { createAuthorStorePaidNotificationsSafely } from '../services/authorStorePageNotifications.service.js'
import { sendAuthorStorePdfCompletedReports } from './authorStore.controller.js'
import { completeAdminManualPdfReport, inspectAdminManualPdfReport, unavailableManualPdfReport } from '../services/adminManualPdfReport.service.js'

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
  const amount=Number(b.verified_amount_usd)
  const explicitPaidAt = clean(b.bank_paid_at) ? new Date(clean(b.bank_paid_at)) : null
  if (!admin.id || !admin.email || !UUID.test(buyerId) || !validProducts || b.bank_verified!==true || b.confirm_recipient!==true || !/^[A-Za-z0-9][A-Za-z0-9._/-]{5,99}$/.test(reference) || !Number.isFinite(amount) || amount<=0 || amount>100000 || Math.abs(amount*100-Math.round(amount*100))>1e-7 || (explicitPaidAt && (!Number.isFinite(explicitPaidAt.getTime()) || explicitPaidAt.getTime()>Date.now()+300000)) || reason.length<12 || reason.length>500 || !/^\d{6}$/.test(pin)) return fail(res,400,'Check recipient, PDF, payment details, detailed reason and six-digit Passkey')
  try {
    const verified = await verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:`pdf_manual_release:${buyerId}:${batch ? "batch" : productId}`})
    if (!verified.ok) return fail(res,verified.status || 403,verified.message || 'Admin Passkey verification failed')
    const confirmedAt = new Date()
    const paidAt = explicitPaidAt || confirmedAt
    const confirmation = { confirmed_at: confirmedAt.toISOString(), recorded_bank_paid_at: paidAt.toISOString(),
      bank_paid_at_source: explicitPaidAt ? 'provided' : 'admin_confirm_time_fallback' }
    const {data,error}=await supabase.rpc(batch ? 'admin_pdf_manual_release_v3' : 'admin_pdf_manual_release_v2',{p_buyer_id:buyerId,...(batch ? {p_product_ids:productIds} : {p_product_id:productId}),p_reference:reference,p_amount:amount,p_paid_at:paidAt.toISOString(),p_admin_id:admin.id,p_admin_email:admin.email,p_reason:reason})
    if (error) {
      if (error.code==='PGRST202') return fail(res,503,'Install Manual PDF Release SQL first')
      if (error.code==='23505') return fail(res,409,'Duplicate bank reference or PDF access; no new payment was created')
      if (error.code==='P0001') return fail(res,409,clean(error.message).slice(0,240))
      console.error('ADMIN MANUAL PDF RPC:',error.code,error.message); return fail(res,503,'Manual release could not be confirmed; check Order Recovery before retrying')
    }
    // The SQL payment, quota and access transaction has committed. Delivery-only
    // issues must not turn it into a rejected payment or be fixed by purchasing again.
    let reportStatus = unavailableManualPdfReport()
    try {
      reportStatus = await completeAdminManualPdfReport({
        db: supabase, orderRowId: data.order_row_id, automatic: true, confirmation,
        notify: createAuthorStorePaidNotificationsSafely, send: sendAuthorStorePdfCompletedReports,
      })
    } catch {
      console.error('ADMIN MANUAL PDF REPORT: delivery status could not be verified')
    }
    noStore(res)
    return res.json({...data,...confirmation,report_status:reportStatus,report_warning:reportStatus.report_warning})
  } catch(error) { console.error('ADMIN MANUAL PDF RELEASE:',error.message); return fail(res,503,'Manual release unavailable; check Order Recovery before retrying') }
}


// Delivery-only retry: existing paid manual orders, same Owner/Admin and Passkey
// protection. No financial RPC or access grant is called by this endpoint.
export async function retryAdminManualPdfReport(req,res) {
  if (!allowed(req)) return fail(res,403,'Owner or Admin account required')
  const publicId = clean(req.params.orderId)
  const pin = clean(req.body?.passkey)
  if (!/^A[A-Z0-9]{8,19}$/.test(publicId) || !/^\d{6}$/.test(pin)) return fail(res,400,'Select an order and enter the six-digit Admin Passkey')
  try {
    const verified = await verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:`pdf_manual_report_retry:${publicId}`})
    if (!verified.ok) return fail(res,verified.status || 403,verified.message || 'Admin Passkey verification failed')
    const {data:order,error} = await supabase.from('author_store_orders')
      .select('id,buyer_id,payment_status,pdf_unlock_status,total_usd,request_payload')
      .eq('order_id', publicId).maybeSingle()
    if (error) throw error
    if (!order || order.payment_status!=='paid' || order.pdf_unlock_status!=='unlocked' ||
      !order.request_payload?.manual_pdf_report_attempt?.id) return fail(res,409,'No tracked, paid manual release report is eligible for retry')
    const settlement = await supabase.from('author_store_pdf_manual_settlements')
      .select('buyer_id,verified_amount_usd').eq('order_id',order.id).maybeSingle()
    if (settlement.error) throw settlement.error
    if (!settlement.data || settlement.data.buyer_id!==order.buyer_id ||
      Number(settlement.data.verified_amount_usd)!==Number(order.total_usd)) return fail(res,409,'Manual bank settlement needs review')
    let reportStatus = unavailableManualPdfReport()
    try {
      reportStatus = await completeAdminManualPdfReport({
        db: supabase, orderRowId: order.id, notify: createAuthorStorePaidNotificationsSafely, send: sendAuthorStorePdfCompletedReports,
      })
    } catch {
      console.error('ADMIN MANUAL PDF REPORT RETRY: delivery status could not be verified')
    }
    noStore(res)
    return res.json({ok:true,order_id:publicId,no_new_payment:true,report_status:reportStatus,report_warning:reportStatus.report_warning})
  } catch {
    return fail(res,503,'Unable to verify report retry. No new payment was created. Check Order Recovery before retrying.')
  }
}

// Status inspection is read-only; never release access or send a message here.
export async function getAdminManualPdfReportStatus(req,res) {
  if (!allowed(req)) return fail(res,403,'Owner or Admin account required')
  const publicId = clean(req.params.orderId)
  if (!/^A[A-Z0-9]{8,19}$/.test(publicId)) return fail(res,400,'Invalid PDF order ID')
  try {
    const reportStatus = await inspectAdminManualPdfReport({db:supabase,publicId})
    noStore(res)
    return res.json({ok:true,order_id:publicId,report_status:reportStatus})
  } catch {
    return fail(res,503,'Unable to verify report status')
  }
}

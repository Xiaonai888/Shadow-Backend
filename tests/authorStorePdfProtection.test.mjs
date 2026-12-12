import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pdfProtectionState, verifyPurchasedPdf, retireAuthorStorePdf, loadPurchasedPdfPage } from '../src/services/authorStorePdfProtection.service.js'
const buyerId='11111111-1111-4111-8111-111111111111'
const productId='22222222-2222-4222-8222-222222222222'
const pageId='33333333-3333-4333-8333-333333333333'
const removed='2026-12-12T00:00:00Z', end='2027-03-12T00:00:00Z'
const product={id:productId,product_type:'pdf',pdf_removed_at:removed,protection_expires_at:end}
function fake(value) { const calls=[]; return {calls,async rpc(name,args){calls.push({name,args});return {data:value,error:null}}} }
test('absolute deadline; active, protected, expired and malformed',()=>{
  assert.equal(pdfProtectionState({}), 'active')
  assert.equal(pdfProtectionState(product,Date.parse(end)-1),'protected')
  assert.equal(pdfProtectionState(product,Date.parse(end)),'expired')
  assert.equal(pdfProtectionState({pdf_removed_at:removed}),'expired')
})
test('one buyer-specific RPC per read; expired result cannot be reused',async()=>{
  const db=fake({ok:true,purchase:{product_id:productId},product})
  assert.equal((await verifyPurchasedPdf(db,{buyerId,productId,now:()=>Date.parse(end)-1})).product.id,productId)
  assert.equal(db.calls.length,1)
  assert.deepEqual(db.calls[0].args,{p_buyer_id:buyerId,p_product_id:productId})
  assert.equal((await verifyPurchasedPdf(db,{buyerId,productId,now:()=>Date.parse(end)})).status,410)
})
test('denial and DB errors fail closed',async()=>{
  assert.equal((await verifyPurchasedPdf(fake({ok:false,code:'PDF_ACCESS_DENIED'}),{buyerId,productId})).status,403)
  await assert.rejects(verifyPurchasedPdf({rpc:async()=>({error:new Error('db unavailable')})},{buyerId,productId}),/db unavailable/)
})
test('retire uses existing idempotent RPC, no fan-out',async()=>{
  const db=fake({ok:true,already_removed:true,protection_expires_at:end})
  assert.equal((await retireAuthorStorePdf(db,{productId,authorPageId:pageId,userId:buyerId})).protection_expires_at,end)
  assert.equal(db.calls.length,1)
  assert.equal(db.calls[0].name,'retire_author_store_pdf_v1')
})
test('page limit and cursor validated before RPC',async()=>{
  const cursor={created_at:removed,id:productId},db=fake({ok:true,downloads:[],has_more:false,next_cursor:null})
  await loadPurchasedPdfPage(db,{buyerId,limit:100,cursor:JSON.stringify(cursor)})
  assert.equal(db.calls[0].args.p_limit,20)
  assert.equal(db.calls[0].args.p_before_id,productId)
  await assert.rejects(loadPurchasedPdfPage(db,{buyerId,cursor:'bad'}),/Invalid PDF cursor/)
  assert.equal(db.calls.length,1)
})

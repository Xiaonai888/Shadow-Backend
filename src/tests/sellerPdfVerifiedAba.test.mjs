import test from 'node:test'
import assert from 'node:assert/strict'
import { claimSellerVerifiedAba, sellerPdfVerifiedAbaReady } from '../services/sellerPdfVerifiedAba.service.js'
const id='10000000-0000-4000-8000-000000000001', buyer='10000000-0000-4000-8000-000000000002'
const env={SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE:'true',SHADOW_DEPLOYMENT_ENV:'staging'}
const order={id,buyer_id:buyer,order_id:'A123456789',currency:'USD',total_usd:'8.00'}
const row={...order,status:'under_review',payment_status:'paid',items:[{product_type:'pdf'}]}
const claim={orderId:id,state:'claimed',allocation:'seller',replay:false}
function mock(data=claim,returned=row,error=null){const calls=[];const db={async rpc(...args){calls.push(['rpc',...args]);return {data,error}},from(name){calls.push(['from',name]);return {select(){return this},eq(k,v){calls.push(['eq',k,v]);return this},async maybeSingle(){return {data:returned,error:null}}}}};return {db,calls}}
const run=(db,o=order,options={})=>claimSellerVerifiedAba(db,o,{verified:true,env,...options})
test('default off; no DB call',async()=>{const f=mock();assert.equal(await run(f.db,order,{env:{}}),null);assert.equal(f.calls.length,0)})
test('production or public accounting enabled cannot activate staging bridge',()=>{assert.equal(sellerPdfVerifiedAbaReady({...env,SHADOW_DEPLOYMENT_ENV:'production'}),false);assert.equal(sellerPdfVerifiedAbaReady({...env,SHADOW_SELLER_PDF_ACCOUNTING_READY:'true'}),false)})
test('provider verification required',async()=>{const f=mock();await assert.rejects(run(f.db,order,{verified:false}),/NOT_VERIFIED/);assert.equal(f.calls.length,0)})
test('verified ordinary order preserves legacy branch',async()=>{const f=mock({orderId:id,state:'legacy'});assert.equal(await run(f.db),null);assert.equal(f.calls.length,1)})
test('claimed order reloads exact canonical row',async()=>{const f=mock();assert.deepEqual(await run(f.db),row);assert.deepEqual(f.calls[0],['rpc','shadow_seller_pdf_claim_verified_aba_v2',{p_order:id,p_ref:order.order_id,p_paid:'8.00',p_currency:'USD'}]);assert.deepEqual(f.calls.slice(2),[['eq','id',id],['eq','buyer_id',buyer]])})
test('no allocation still returns paid order',async()=>assert.deepEqual(await run(mock({...claim,allocation:'none'}).db),row))
test('replay is accepted without legacy update',async()=>assert.deepEqual(await run(mock({...claim,replay:true}).db),row))
test('unknown response fails closed',async()=>{for(const x of [null,{...claim,orderId:buyer},{...claim,state:'bad'},{...claim,allocation:'bad'},{...claim,replay:'false'}])await assert.rejects(run(mock(x).db),/INVALID_CLAIM/)})
test('RPC error never falls back',async()=>await assert.rejects(run(mock(null,row,new Error('uncertain commit')).db),/uncertain commit/))
test('missing or mismatched paid row never falls back',async()=>{for(const x of [null,{...row,buyer_id:id},{...row,payment_status:'pending'},{...row,status:'refunded'},{...row,items:null}])await assert.rejects(run(mock(claim,x).db),/RELOAD_REQUIRED/)})
test('non-direct ABA orders unchanged',async()=>{for(const x of [{...order,request_payload:{payment_method:'binance'}},{...order,aba_payload:{mode:'shared_aba_payment_link'}},{...order,currency:'KHR'}]){const f=mock();assert.equal(await run(f.db,x),null);assert.equal(f.calls.length,0)}})
test('invalid paid amount rejected',async()=>{for(const x of ['0','3.999','NaN','-8',''])await assert.rejects(run(mock().db,{...order,total_usd:x}),/INVALID_AMOUNT/)})

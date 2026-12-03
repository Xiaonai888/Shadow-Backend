import test from 'node:test'
import assert from 'node:assert/strict'
import {createReceiptOrderBinding} from '../src/services/payment-receipt/receiptOrderBinding.service.js'
const reader='10000000-0000-4000-8000-000000000001',submission='10000000-0000-4000-8000-000000000002',order='10000000-0000-4000-8000-000000000003'
const good={submissionId:submission,orderId:order,boundAt:'2026-12-03T00:00:00Z',status:'bound_for_review',orderPaymentStatus:'pending',orderAmountMinor:1200,currency:'USD',paymentApproved:false}
function mock(data=good,error=null){const calls=[];const db={rpc(name,args){calls.push({name,args});return {abortSignal(){return Promise.resolve({data,error})}}}};return {service:createReceiptOrderBinding({db}),calls}}
const bind=s=>s.bind(reader,submission,order)
test('valid association uses trusted RPC only',async()=>{const {service,calls}=mock();assert.deepEqual(await bind(service),good);assert.deepEqual(calls,[{name:'shadow_receipt_bind_order_v1',args:{p_submission_id:submission,p_reader_id:reader,p_order_id:order}}])})
for(const index of [0,1,2])test(`invalid identifier ${index} rejected before database`,async()=>{const {service,calls}=mock();const args=[reader,submission,order];args[index]='invalid';await assert.rejects(service.bind(...args),{code:'RECEIPT_INVALID_ID'});assert.equal(calls.length,0)})
for(const [code,status] of [['RECEIPT_ACCESS_DENIED',403],['RECEIPT_ORDER_NOT_FOUND',404],['RECEIPT_ORDER_BINDING_CONFLICT',409],['RECEIPT_NOT_FOUND',404]])test(`database ${code} propagated safely`,async()=>{const {service}=mock(null,{message:code});await assert.rejects(bind(service),{code,statusCode:status})})
for(const [field,value] of [['paymentApproved',true],['orderAmountMinor',1.5],['orderId',reader],['currency','KHR'],['boundAt','bad'],['status','paid']])test(`invalid RPC field ${field} rejected`,async()=>{const {service}=mock({...good,[field]:value});await assert.rejects(bind(service),{code:'RECEIPT_BINDING_INVALID_RESPONSE',statusCode:503})})
test('unknown database error does not leak details',async()=>{const {service}=mock(null,{message:'private database detail'});await assert.rejects(bind(service),{code:'RECEIPT_BINDING_UNAVAILABLE',message:'RECEIPT_BINDING_UNAVAILABLE'})})
test('extra database fields are not exposed',async()=>{const {service}=mock({...good,privateField:'not for reader'});assert.deepEqual(await bind(service),good)})

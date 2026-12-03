import test from 'node:test'
import assert from 'node:assert/strict'
import {createReceiptApprovalReadiness} from '../src/services/payment-receipt/receiptApprovalReadiness.service.js'
const id='11111111-1111-4111-8111-111111111111',order='22222222-2222-4222-8222-222222222222'
const checks={scope:true,exactBankMatch:true,orderAmount:true,unpaidLooking:true,paymentAfterOrder:true,noPreorderConflict:true,trustedOrderPaymentLink:false,sharedAtomicClaim:false,verifiedFinalizer:false}
const base={submissionId:id,orderId:order,status:'candidate_manual_review',checks,canAutoApprove:false,paymentApproved:false}
function setup(data=base,error=null,outlet='SHADOW'){
 const calls=[];const inspect=createReceiptApprovalReadiness({expectedOutlet:outlet,db:{rpc(name,args){calls.push({name,args});return {abortSignal:async()=>({data,error})}}}})
 return {inspect,calls}
}
test('exact candidate remains manual and only reads the readiness RPC',async()=>{const {inspect,calls}=setup();assert.deepEqual(await inspect(id),base);assert.deepEqual(calls,[{name:'shadow_receipt_approval_readiness_v1',args:{p_submission_id:id,p_expected_outlet:'SHADOW'}}])})
test('invalid ID makes no RPC',async()=>{const {inspect,calls}=setup();await assert.rejects(inspect('bad'),{code:'RECEIPT_INVALID_ID'});assert.equal(calls.length,0)})
test('unbound receipt is safe',async()=>{const {inspect}=setup({submissionId:id,status:'awaiting_order_binding',checks:{},canAutoApprove:false,paymentApproved:false});assert.equal((await inspect(id)).status,'awaiting_order_binding')})
test('upload pending is safe',async()=>{const {inspect}=setup({submissionId:id,status:'receipt_not_submitted',checks:{},canAutoApprove:false,paymentApproved:false});assert.equal((await inspect(id)).paymentApproved,false)})
test('unexpected approval flag rejected',async()=>{await assert.rejects(setup({...base,canAutoApprove:true}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('unexpected paid flag rejected',async()=>{await assert.rejects(setup({...base,paymentApproved:true}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('trusted link cannot silently turn true',async()=>{await assert.rejects(setup({...base,checks:{...checks,trustedOrderPaymentLink:true}}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('shared claim cannot silently turn true',async()=>{await assert.rejects(setup({...base,checks:{...checks,sharedAtomicClaim:true}}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('finalizer cannot silently turn true',async()=>{await assert.rejects(setup({...base,checks:{...checks,verifiedFinalizer:true}}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('cross-receipt response rejected',async()=>{await assert.rejects(setup({...base,submissionId:order}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('unknown status rejected',async()=>{await assert.rejects(setup({...base,status:'paid'}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('missing checks rejected',async()=>{await assert.rejects(setup({...base,checks:{}}).inspect(id),{code:'RECEIPT_APPROVAL_INVALID_RESPONSE'})})
test('database failure fails closed',async()=>{await assert.rejects(setup(null,{message:'private internal error'}).inspect(id),{code:'RECEIPT_APPROVAL_CHECK_UNAVAILABLE'})})
test('missing receipt maps to 404',async()=>{await assert.rejects(setup(null,{message:'RECEIPT_NOT_FOUND'}).inspect(id),{statusCode:404})})
test('missing configured outlet is sent as null',async()=>{const {inspect,calls}=setup(base,null,' ');await inspect(id);assert.equal(calls[0].args.p_expected_outlet,null)})
test('extra private fields are not returned',async()=>{const result=await setup({...base,bank:{secret:'private'},checks:{...checks,private:'private'}}).inspect(id);assert.deepEqual(result,base)})

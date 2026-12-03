import test from 'node:test'
import assert from 'node:assert/strict'
import { createReceiptChatNotice } from '../src/services/payment-receipt/receiptChatNotice.service.js'
const submissionId='12345678-1234-4123-8123-123456789001'
const readerId='12345678-1234-4123-8123-123456789002'
const recipientUserId='12345678-1234-4123-8123-123456789003'
const conversationId='12345678-1234-4123-8123-123456789004'
const claim={submissionId,senderUserId:readerId,recipientUserId,conversationId}
function fixture({ claimed=claim, claimError=false, completeError=false, response={sent:true}, throws=false }={}) {
  const calls=[],pushes=[],logs=[]; let used=false
  const db={rpc(name,args){calls.push({name,args});return {async abortSignal(){
    if(name==='shadow_receipt_claim_chat_notice_v1'){
      if(claimError)return {error:{message:'private'}}
      if(used)return {data:null};used=true;return {data:claimed}
    }
    return completeError?{error:{message:'private'}}:{data:true}
  }}}}
  const dispatch=createReceiptChatNotice({db,sendPush:async payload=>{pushes.push(payload);if(throws)throw new Error('private');return response},logger:{warn:v=>logs.push(v)}})
  return {dispatch,calls,pushes,logs}
}
const input={submissionId,readerId}
test('successful notice uses existing author push without payment details',async()=>{const f=fixture();assert.deepEqual(await f.dispatch(input),{state:'sent'});assert.equal(f.pushes[0].recipientUserId,recipientUserId);assert.equal(f.pushes[0].recipientRole,'author');assert.equal(f.pushes[0].conversationId,conversationId);assert.equal(f.pushes[0].messageId,undefined);assert.equal(f.calls[1].args.p_state,'sent');assert.doesNotMatch(JSON.stringify(f.pushes),/amount|transactionId|imageUrl|ocr/i)})
test('duplicate finish has one push',async()=>{const f=fixture();await f.dispatch(input);assert.equal((await f.dispatch(input)).state,'not_claimed');assert.equal(f.pushes.length,1)})
test('concurrent claims have one push (mock RPC)',async()=>{const f=fixture();await Promise.all([f.dispatch(input),f.dispatch(input)]);assert.equal(f.pushes.length,1)})
test('invalid ids are rejected before database',async()=>{const f=fixture();assert.equal((await f.dispatch({...input,readerId:'bad'})).state,'invalid');assert.equal(f.calls.length,0)})
test('no claim sends nothing',async()=>{const f=fixture({claimed:null});assert.equal((await f.dispatch(input)).state,'not_claimed');assert.equal(f.pushes.length,0)})
test('mismatched sender is denied',async()=>{const f=fixture({claimed:{...claim,senderUserId:recipientUserId}});assert.equal((await f.dispatch(input)).state,'unknown');assert.equal(f.pushes.length,0)})
test('self-target is denied',async()=>{const f=fixture({claimed:{...claim,recipientUserId:readerId}});await f.dispatch(input);assert.equal(f.pushes.length,0)})
test('claim database outage does not throw',async()=>{const f=fixture({claimError:true});assert.equal((await f.dispatch(input)).state,'unavailable');assert.equal(f.pushes.length,0);assert.doesNotMatch(f.logs.join(),/private/)})
test('unconfigured push is skipped',async()=>{const f=fixture({response:{sent:false,reason:'not_configured'}});assert.equal((await f.dispatch(input)).state,'skipped')})
test('provider error marked failed',async()=>{const f=fixture({response:{sent:false,reason:'provider_error'}});assert.equal((await f.dispatch(input)).state,'failed')})
test('ambiguous transport failure not retried',async()=>{const f=fixture({throws:true});assert.equal((await f.dispatch(input)).state,'unknown');await f.dispatch(input);assert.equal(f.pushes.length,1);assert.doesNotMatch(f.logs.join(),/private/)})
test('completion failure does not turn successful delivery into exception',async()=>{const f=fixture({completeError:true});assert.equal((await f.dispatch(input)).state,'sent');assert.equal(f.pushes.length,1);assert.ok(f.logs.includes('RECEIPT_CHAT_NOTICE_COMPLETION_FAILED'))})

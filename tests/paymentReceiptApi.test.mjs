import test from 'node:test'
import assert from 'node:assert/strict'
import {createReceiptApi} from '../src/services/payment-receipt/receiptApi.service.js'
const reader='11111111-1111-4111-8111-111111111111', author='22222222-2222-4222-8222-222222222222',conversation='33333333-3333-4333-8333-333333333333',campaign='44444444-4444-4444-8444-444444444444',submission='55555555-5555-4555-8555-555555555555'
const staging=`payment-receipts/staging/${submission}`, sealed=`payment-receipts/sealed/${submission}`
const start={submissionId:submission,conversationId:conversation,campaignId:campaign,contentType:'image/png',byteSize:100}
const finish={submissionId:submission,objectKey:staging,ocr:{fields:{transactionId:'000123',senderName:'RA LEYLEY'},warnings:[],trusted:true,status:'approved',confidence:100}}
function setup(overrides={},options={}){
 const calls=[];const row={submission_id:submission,reader_id:reader,author_id:author,conversation_id:conversation,campaign_id:campaign,staging_key:staging,sealed_key:sealed,content_type:'image/png',byte_size:100,state:'upload_pending',expires_at:'2030-01-01T00:10:00Z',...overrides}
 const db={from(name){assert.equal(name,'shadow_receipt_submissions_v1');return {select(){return this},eq(k,v){calls.push([k,v]);return this},maybeSingle(){return this},abortSignal(){return Promise.resolve({data:row,error:null})}}},rpc(name,args){calls.push([name,args]);return {abortSignal:async()=>({data:{submissionId:submission,status:'awaiting_order',submittedAt:'2030-01-01T00:00:01Z'},error:null})}}}
 const access={available:async input=>{calls.push(['available',input]);return {authorId:author}},chat:async input=>{calls.push(['chat',input]);return author}}
 const r2={begin:async r=>{calls.push(['begin',r]);return {uploadUrl:'https://example.invalid',objectKey:staging}},seal:async r=>{calls.push(['seal',r]);return {ContentType:r.content_type,ContentLength:r.byte_size,ETag:'"etag"'}}}
 return {api:createReceiptApi({db,access,r2,now:()=>Date.parse('2030-01-01T00:00:00Z'),...options}),calls,row,access}
}
test('begin verifies access and reserves database row before signing',async()=>{const {api,calls}=setup();await api.begin(reader,start);assert.equal(calls[0][0],'available');assert.equal(calls[1][0],'shadow_receipt_reserve_v1');assert.equal(calls.at(-1)[0],'begin');assert.equal(calls[1][1].p_author_id,author)})
test('begin rejects file bytes and unknown fields',async()=>{const {api,calls}=setup();await assert.rejects(api.begin(reader,{...start,image:'base64'}),{code:'RECEIPT_INVALID_JSON'});assert.equal(calls.length,0)})
test('begin rejects oversized image',async()=>{const {api}=setup();await assert.rejects(api.begin(reader,{...start,byteSize:3145729}),{code:'RECEIPT_INVALID_IMAGE'})})
test('begin rejects unsupported MIME',async()=>{const {api}=setup();await assert.rejects(api.begin(reader,{...start,contentType:'image/svg+xml'}),{code:'RECEIPT_INVALID_IMAGE'})})
test('begin requires real campaign ID',async()=>{const {api}=setup();await assert.rejects(api.begin(reader,{...start,campaignId:null}),{code:'RECEIPT_INVALID_ID'})})
test('finish seals before RPC; OCR is never trusted',async()=>{const {api,calls}=setup();const result=await api.finish(reader,finish);assert.equal(result.status,'awaiting_order');assert.equal(calls.at(-2)[0],'seal');const args=calls.at(-1)[1];assert.equal(args.p_ocr.trusted,false);assert.equal(args.p_ocr.fields.transactionId,'000123');assert.equal(args.p_verified_size,100);assert.equal(args.p_ocr.status,undefined)})
test('finish denies foreign object key',async()=>{const {api,calls}=setup();await assert.rejects(api.finish(reader,{...finish,objectKey:'elsewhere'}),{code:'RECEIPT_OBJECT_MISMATCH'});assert.equal(calls.length,0)})
test('finish rejects unexpected OCR image payload',async()=>{const {api}=setup();await assert.rejects(api.finish(reader,{...finish,ocr:{fields:{image:'fake'}}}),{code:'RECEIPT_INVALID_JSON'})})
test('finish denies chat association mismatch',async()=>{const {api,access,calls}=setup();access.chat=async()=>reader;await assert.rejects(api.finish(reader,finish),{code:'RECEIPT_ACCESS_DENIED'});assert.ok(!calls.some(c=>c[0]==='seal'))})
test('finish rejects expired pending ticket',async()=>{const {api,calls}=setup({expires_at:'2029-01-01T00:00:00Z'});await assert.rejects(api.finish(reader,finish),{code:'RECEIPT_TICKET_EXPIRED'});assert.ok(!calls.some(c=>c[0]==='seal'))})
test('finish retry returns existing state without copying or writing again',async()=>{const {api,calls}=setup({state:'awaiting_order',submitted_at:'2029-12-31T23:59:00Z'});assert.equal((await api.finish(reader,finish)).status,'awaiting_order');assert.ok(!calls.some(c=>['seal','shadow_receipt_submit_v1'].includes(c[0])))})

test('successful finish triggers receipt notice with only trusted IDs after persistence',async()=>{
 const notices=[];const {api,calls}=setup({}, {notifySubmitted:async input=>{assert.equal(calls.at(-1)[0],'shadow_receipt_submit_v1');notices.push(input)}})
 const result=await api.finish(reader,finish);assert.equal(result.status,'awaiting_order');assert.deepEqual(notices,[{submissionId:submission,readerId:reader}])
})
test('begin never dispatches a receipt notification',async()=>{
 const notices=[];const {api}=setup({}, {notifySubmitted:input=>notices.push(input)})
 await api.begin(reader,start);assert.equal(notices.length,0)
})
test('failed authorization never dispatches a receipt notification',async()=>{
 const notices=[];const {api,access}=setup({}, {notifySubmitted:input=>notices.push(input)})
 access.chat=async()=>reader;await assert.rejects(api.finish(reader,finish),{code:'RECEIPT_ACCESS_DENIED'});assert.equal(notices.length,0)
})
test('successful retry can dispatch a queued notice without resealing; SQL claim handles deduplication',async()=>{
 const notices=[];const {api,calls}=setup({state:'awaiting_order',submitted_at:'2029-12-31T23:59:00Z'},{notifySubmitted:input=>notices.push(input)})
 await api.finish(reader,finish);assert.equal(notices.length,1);assert.ok(!calls.some(c=>['seal','shadow_receipt_submit_v1'].includes(c[0])))
})
test('finish does not wait for an unresolved push',async()=>{
 let release;const pending=new Promise(resolve=>{release=resolve});let invoked=false
 const {api}=setup({}, {notifySubmitted:()=>{invoked=true;return pending}})
 try{const result=await api.finish(reader,finish);assert.equal(result.status,'awaiting_order');assert.equal(invoked,true)}finally{release()}
})
test('notice rejection does not change saved receipt response',async()=>{
 const {api}=setup({}, {notifySubmitted:async()=>{throw new Error('private provider error')}})
 assert.equal((await api.finish(reader,finish)).status,'awaiting_order');await new Promise(resolve=>setImmediate(resolve))
})

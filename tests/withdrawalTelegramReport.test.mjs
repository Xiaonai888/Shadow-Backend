import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWithdrawalTelegramReport, buildWithdrawalQrView, validWithdrawalWebhookSecret, createWithdrawalTelegramWebhook } from '../src/services/withdrawalTelegramReport.service.js'
const id = '8907d16c-3e66-4cf5-a83a-0f5cd104850a'
const row = { id, status:'in_review', amount_usd:10, created_at:'2026-12-13T14:14:00Z', payment_method_snapshot:{ bank_name:'ACLEDA', account_name:'Example', qr_image_url:'https://example.com/qr.png', account_number:'PRIVATE-123' } }
const snapshot = { author_name:'A < B', author_username:'example', available_balance_cents:2500 }
const keys = (r=row,s=snapshot) => buildWithdrawalTelegramReport(r,s,{nativeQr:false}).reply_markup.inline_keyboard
const intent = button => new URL(button.url).searchParams.get('action')
test('exact 1/2/1 native keyboard and secure links', () => {
  const k = keys(); assert.deepEqual(k.map(a=>a.length),[1,2,1]); assert.deepEqual(k.flat().map(intent),['qr','approve','reject',null]);
  for(const b of k.flat()){const u=new URL(b.url);assert.equal(u.origin,'https://admin.shadowerabook.site');assert.equal(u.searchParams.get('withdrawal'),id);assert.equal(u.searchParams.get('tab'),'store')}
})
test('balance and names are truthful, escaped; no bank account number',()=>{const s=buildWithdrawalTelegramReport(row,snapshot).text; assert.match(s,/\$25\.00/);assert.match(s,/\$10\.00/);assert.match(s,/A &lt; B/);assert.doesNotMatch(s,/PRIVATE-123/)})
test('approved recorded request cannot show reject',()=>{assert.deepEqual(keys({...row,status:'approved',paid_transaction_id:'original'}).flat().map(intent),['qr','payment',null])})
test('approved unrecorded allows reject',()=>{assert.deepEqual(keys({...row,status:'approved'}).flat().map(intent),['qr','payment','reject',null])})
test('paid only has payment details and admin link',()=>{assert.deepEqual(keys({...row,status:'paid',paid_amount_usd:10}).flat().map(intent),['paid',null])})
test('rejected only has admin link',()=>{assert.deepEqual(keys({...row,status:'rejected'}).flat().map(intent),[null])})
test('unsafe QR and missing balance omitted',()=>{const r=buildWithdrawalTelegramReport({...row,payment_method_snapshot:{qr_image_url:'javascript:alert(1)'}},{...snapshot,available_balance_cents:null});assert.match(r.text,/QR: Not available/);assert.match(r.text,/Balance before request: <b>Unavailable/);assert.deepEqual(r.reply_markup.inline_keyboard.map(a=>a.length),[2,1])})

const chat = '-1001234567890', secret = 's'.repeat(40)
const mapped = { ...snapshot, chat_id:chat, message_id:42, delivery_state:'sent' }
test('native keyboard remains 1/2/1 with callback only on View QR',()=>{
 const k=buildWithdrawalTelegramReport(row,snapshot,{nativeQr:true}).reply_markup.inline_keyboard
 assert.deepEqual(k.map(a=>a.length),[1,2,1]);assert.equal(k[0][0].callback_data,`wdqr:${id}`);assert.equal(k[0][0].url,undefined);assert.deepEqual(k.slice(1).flat().map(intent),['approve','reject',null])
})
test('QR rich view uses original image and separate download/back rows',()=>{
 const q=buildWithdrawalQrView(row);assert.equal(q.rich_message.media[0].media.media,row.payment_method_snapshot.qr_image_url);assert.match(q.rich_message.html,/PAYMENT QR/);assert.doesNotMatch(q.rich_message.html,/NEW WITHDRAWAL REQUEST/);assert.deepEqual(q.reply_markup.inline_keyboard.map(a=>a.length),[1,1]);assert.equal(intent(q.reply_markup.inline_keyboard[0][0]),'qr');assert.equal(q.reply_markup.inline_keyboard[1][0].callback_data,`wdback:${id}`)
})
test('closed request cannot show QR; fallback stays navigable',()=>{
 assert.equal(buildWithdrawalQrView({...row,status:'paid'}),null);const q=buildWithdrawalQrView(row,{withImage:false});assert.match(q.text,/preview unavailable/);assert.equal(q.reply_markup.inline_keyboard[1][0].callback_data,`wdback:${id}`)
})
test('secret must match and meet minimum length',()=>{assert.equal(validWithdrawalWebhookSecret(secret,secret),true);assert.equal(validWithdrawalWebhookSecret('x'.repeat(40),secret),false);assert.equal(validWithdrawalWebhookSecret('abc','abc'),false)})
function mock({action='wdqr', group=chat, supplied=secret, member='administrator', messageId=42, current=row, failRich=false}={}) {
 const calls=[];let writes=0, status
 const db={from(table){return {select(){return this},eq(){return this},is(){return this},async maybeSingle(){return {data:table==='author_store_withdrawal_telegram_reports'?mapped:current,error:null}},update(){writes++;throw Error('no writes allowed')}}}}
 const api=async(method,payload)=>{calls.push({method,payload});if(method==='getChatMember')return {status:member};if(failRich&&payload.rich_message)throw Error('unsupported');return true}
 const handler=createWithdrawalTelegramWebhook({db,api,enabled:()=>true,getSecret:()=>secret,getChat:()=>chat})
 const req={get:()=>supplied,body:{callback_query:{id:'cb1',data:`${action}:${id}`,from:{id:123,is_bot:false},message:{chat:{id:Number(group)},message_id:messageId}}}}
 const res={sendStatus(n){status=n;return this}}
 return {calls,run:async()=>{await handler(req,res);return {status,writes}}}
}
test('callback rejects wrong webhook secret before calls',async()=>{const m=mock({supplied:'bad'});assert.deepEqual(await m.run(),{status:403,writes:0});assert.equal(m.calls.length,0)})
test('callback rejects other chat and unmapped message',async()=>{for(const opts of [{group:'-100111'},{messageId:43}]){const m=mock(opts);assert.deepEqual(await m.run(),{status:200,writes:0});assert.deepEqual(m.calls.map(c=>c.method),['answerCallbackQuery'])}})
test('ordinary group members cannot open QR',async()=>{const m=mock({member:'member'});await m.run();assert.equal(m.calls.some(c=>c.method==='editMessageText'),false)})
test('authorized QR callback edits mapped message without DB writes',async()=>{const m=mock();assert.deepEqual(await m.run(),{status:200,writes:0});const e=m.calls.find(c=>c.method==='editMessageText');assert.equal(e.payload.message_id,42);assert.ok(e.payload.rich_message)})
test('Back restores current report; paid status never exposes QR',async()=>{for(const opts of [{action:'wdback'},{current:{...row,status:'paid',paid_amount_usd:10}}]){const m=mock(opts);await m.run();const e=m.calls.find(c=>c.method==='editMessageText');assert.ok(e.payload.text);assert.equal(e.payload.rich_message,undefined);if(opts.current)assert.doesNotMatch(e.payload.text,/NEW WITHDRAWAL REQUEST/)}})
test('unsupported media falls back to secure download, no extra message',async()=>{const m=mock({failRich:true});await m.run();const edits=m.calls.filter(c=>c.method==='editMessageText');assert.equal(edits.length,2);assert.match(edits[1].payload.text,/preview unavailable/);assert.equal(m.calls.some(c=>c.method==='sendMessage'),false)})

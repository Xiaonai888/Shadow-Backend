import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWithdrawalTelegramReport } from '../src/services/withdrawalTelegramReport.service.js'
const id = '8907d16c-3e66-4cf5-a83a-0f5cd104850a'
const row = { id, status:'in_review', amount_usd:10, created_at:'2026-12-13T14:14:00Z', payment_method_snapshot:{ bank_name:'ACLEDA', account_name:'Example', qr_image_url:'https://example.com/qr.png', account_number:'PRIVATE-123' } }
const snapshot = { author_name:'A < B', author_username:'example', available_balance_cents:2500 }
const keys = (r=row,s=snapshot) => buildWithdrawalTelegramReport(r,s).reply_markup.inline_keyboard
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

import test from 'node:test'
import assert from 'node:assert/strict'
import {createPromotionSlotAlertV2,formatSlotAlertV2} from '../src/services/telegramPromotion/slotAlertV2.service.js'
import {createPromotionSlotMonitorV2,classifySlotV2,PromotionSlotReportInputError} from '../src/services/telegramPromotion/slotMonitorV2.service.js'
const claimId='12345678-1234-1234-1234-123456789abc'
const row={language:'km',slot_key:'2026-11-29T21:00',status:'retrying',attempts:3,reason:'SQL <timeout>',due_at:'2026-11-29T14:00:00Z',expires_at:'2026-11-29T17:00:00Z',next_attempt_at:'2026-11-29T14:30:00Z'}
const now=Date.parse('2026-11-29T14:15:00Z')
function fixture({rows=[row],send,configured=true,finishCount=rows.length}={}){
  const calls=[],errors=[],sent=[]
  let claimed=false
  const db={async rpc(name,args){calls.push({name,args});if(name.endsWith('claim_slot_alert')){if(claimed||!rows.length)return {data:{claimId:null,rows:[]}};claimed=true;return {data:{claimId,rows}}}return {data:finishCount}}}
  const service=createPromotionSlotAlertV2({db,send:send??(async(...args)=>{sent.push(args);return {ok:true,result:{message_id:42}}}),chatId:()=>'-100123456789',configured:()=>configured,onError:e=>errors.push(e)})
  return {service,calls,errors,sent}
}
test('alert escapes reason and labels Cambodia time',()=>{const text=formatSlotAlertV2([row]);assert.match(text,/SQL &lt;timeout&gt;/);assert.match(text,/21:00 \(Cambodia\)/)})
test('disabled alert performs no RPC',async()=>{const f=fixture({configured:false});assert.equal((await f.service.pulse('km')).state,'disabled');assert.equal(f.calls.length,0)})
test('empty claim sends nothing',async()=>{const f=fixture({rows:[]});assert.equal((await f.service.pulse('km')).state,'idle');assert.equal(f.sent.length,0)})
test('confirmed message stores message ID',async()=>{const f=fixture();assert.deepEqual(await f.service.pulse('km'),{state:'sent',count:1});assert.equal(f.calls[1].args.p_message_id,42)})
test('unknown delivery quarantined without resend',async()=>{const f=fixture({send:async()=>{throw new Error('timeout')}});assert.equal((await f.service.pulse('km')).state,'uncertain');assert.equal(f.calls[1].args.p_outcome,'uncertain');assert.equal((await f.service.pulse('km')).state,'idle')})
test('concurrent calls share alert claim',async()=>{const f=fixture();await Promise.all([f.service.pulse('km'),f.service.pulse('km')]);assert.equal(f.sent.length,1);assert.equal(f.calls.length,2)})
test('failed confirmation reported without second send',async()=>{const f=fixture({finishCount:0});assert.equal((await f.service.pulse('km')).state,'error');assert.equal(f.errors.length,1);assert.equal((await f.service.pulse('km')).state,'idle');assert.equal(f.sent.length,1)})
test('actual queue sent overrides stale slot state',()=>assert.equal(classifySlotV2({...row,queue_status:'sent'},now),'sent'))
test('policy skip is not a missed slot',()=>assert.equal(classifySlotV2({...row,status:'skipped'},now),'skipped'))
test('delay and expiry are distinguished',()=>{assert.equal(classifySlotV2(row,now),'delayed');assert.equal(classifySlotV2(row,Date.parse(row.expires_at)),'missed')})
test('report pagination and input validation',async()=>{const db={rpc:async(name,args)=>{assert.equal(name,'telegram_promotion_v2_slot_report');assert.equal(args.p_page,2);return {data:Array(11).fill(row)}}};const report=createPromotionSlotMonitorV2(db,{clock:()=>now});const r=await report.history({language:'km',page:'2'});assert.equal(r.items.length,10);assert.equal(r.has_more,true);assert.equal(r.items[0].effective_status,'delayed');await assert.rejects(()=>report.history({language:'zh'}),PromotionSlotReportInputError)})

import test from 'node:test';
import assert from 'node:assert/strict';
import { dueContentSlots } from './scheduleEngine.js';
import { createContentClaimStore } from './claimStore.js';

const tz = 'Asia/Phnom_Penh';
const at = '2026-12-31T11:00:10.000Z'; // 18:00 Cambodia
const base = {timezone:tz};
test('daily exact minute and oldest-first bounded lookback', () => {
  const due = dueContentSlots({schedule:{...base,mode:'DAILY',times:['18:00','18:01']},now:'2026-12-31T11:01:15.000Z',lookbackMinutes:2});
  assert.deepEqual(due.map(v=>v.slotKey),['2026-12-31T18:00@Asia/Phnom_Penh','2026-12-31T18:01@Asia/Phnom_Penh']);
});
test('not due outside lookback, cannot create arbitrary future slot', () => {
  assert.deepEqual(dueContentSlots({schedule:{...base,mode:'DAILY',times:['18:00']},now:'2026-12-31T11:21:00Z'}),[]);
  assert.throws(()=>dueContentSlots({schedule:{...base,mode:'DAILY',times:['18:00']},lookbackMinutes:21}));
});
test('single local date and time',()=>{
  assert.equal(dueContentSlots({schedule:{...base,mode:'SINGLE',date:'2026-12-31',startTime:'18:00'},now:at}).length,1);
  assert.equal(dueContentSlots({schedule:{...base,mode:'SINGLE',date:'2027-01-01',startTime:'18:00'},now:at}).length,0);
});
test('weekly weekday is Cambodia local weekday',()=>{
  assert.equal(dueContentSlots({schedule:{...base,mode:'WEEKLY',days:['Thu'],times:['18:00']},now:at}).length,1);
  assert.equal(dueContentSlots({schedule:{...base,mode:'WEEKLY',days:['Wed'],times:['18:00']},now:at}).length,0);
});
test('interval six hours uses local wall clock and crosses dates',()=>{
  const s={...base,mode:'INTERVAL',startTime:'07:00',intervalHours:6};
  assert.equal(dueContentSlots({schedule:s,now:'2026-12-31T12:00:00Z'}).length,1); // 19:00
  assert.equal(dueContentSlots({schedule:s,now:'2026-12-31T11:00:00Z'}).length,0);
});
test('spring DST skip does not invent nonexistent local time',()=>{
  const due=dueContentSlots({schedule:{mode:'DAILY',timezone:'America/New_York',times:['02:30']},now:'2026-03-08T07:30:00Z',lookbackMinutes:20});
  assert.deepEqual(due,[]);
});
test('fallback same local slot is deduplicated by local key across independent scans',()=>{
  const s={mode:'DAILY',timezone:'America/New_York',times:['01:30']};
  const a=dueContentSlots({schedule:s,now:'2026-11-01T05:30:00Z'})[0];
  const b=dueContentSlots({schedule:s,now:'2026-11-01T06:30:00Z'})[0];
  assert.equal(a.slotKey,b.slotKey);
  assert.notEqual(a.slotAt,b.slotAt);
});
test('invalid mode, timezone and now fail closed',()=>{
  assert.throws(()=>dueContentSlots({schedule:{mode:'DAILY',timezone:'bad',times:['11:00']}}));
  assert.throws(()=>dueContentSlots({schedule:{...base,mode:'BAD'}}));
  assert.throws(()=>dueContentSlots({schedule:{...base,mode:'DAILY',times:['11:00']},now:'invalid'}));
});
test('claim store uses a single trusted RPC and maps its result',async()=>{
  const calls=[];
  const db={rpc:(name,params)=>{calls.push({name,params});return Promise.resolve({data:[{job_id:'a',content_id:'b',slot_key:`2026-12-31T18:00@${tz}`,source:'AI'}]})}};
  const item=await createContentClaimStore(db).reserve('km','LOVE_QUOTE',{slotAt:'2026-12-31T11:00:00.000Z',slotKey:`2026-12-31T18:00@${tz}`});
  assert.equal(item.jobId,'a');assert.equal(calls.length,1);assert.equal(calls[0].name,'shadow_aic_reserve_slot_v1');
});
test('claim store rejects malformed slots and handles no-content safely',async()=>{
  const db={rpc:()=>Promise.resolve({data:[]})};const store=createContentClaimStore(db);
  assert.equal(await store.reserve('km','LOVE_QUOTE',{slotAt:'2026-12-31T11:00:00.000Z',slotKey:`2026-12-31T18:00@${tz}`}),null);
  await assert.rejects(store.reserve('km','LOVE_QUOTE',{slotAt:'invalid',slotKey:'bad'}),{status:400});
  await assert.rejects(store.reserve('wrong','LOVE_QUOTE',{slotAt:'2026-12-31T11:00:00.000Z',slotKey:`2026-12-31T18:00@${tz}`}),{status:400});
});

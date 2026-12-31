import test from 'node:test';import assert from 'node:assert/strict';import {createReservationWorker} from './reservationWorker.js';
const row={language:'km',category_id:'LOVE_QUOTE',auto_post_enabled:true,schedule:{mode:'DAILY',timezone:'Asia/Phnom_Penh',times:['07:00']}};
const env=()=>({ADMIN_AI_CONTENT_ENABLED:'true',ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED:'true'});
const make=(opts={})=>createReservationWorker({env:env(),clock:()=>new Date('2026-12-31T00:00:00Z'),loadScopes:async()=>[row],resolveDestination:async()=>({id:"page",language:"km"}),claim:{reserve:async()=>({})},...opts});
test('default off no reads',async()=>{assert.equal((await make({env:{},loadScopes:()=>{throw Error()}}).tick()).skipped,true)});
test('due reservation',async()=>{assert.equal((await make().tick()).reserved,1)});
test('bounded attempts',async()=>{assert.equal((await make({loadScopes:async()=>Array(100).fill(row)}).tick()).attempted,20)});
test('over limit fails closed',async()=>{await assert.rejects(make({loadScopes:async()=>Array(101).fill(row)}).tick())});
test('stop after read',async()=>{const e=env();assert.equal((await make({env:e,loadScopes:async()=>{e.ADMIN_AI_CONTENT_ENABLED='false';return [row]}}).tick()).attempted,0)});
test('single flight',async()=>{let release;const w=make({loadScopes:()=>new Promise(r=>release=r)});const p=w.tick();assert.equal((await w.tick()).skipped,true);release([row]);await p});
test('claim error isolated',async()=>{assert.equal((await make({claim:{reserve:async()=>{throw Error()}}}).tick()).failed,1)});

test("missing destination blocks claim",async()=>{const r=await make({resolveDestination:async()=>null,claim:{reserve:async()=>{throw Error("must not claim")}}}).tick();assert.equal(r.attempted,0);assert.equal(r.failed,1)});
test("stop during destination lookup",async()=>{const e=env();const r=await make({env:e,resolveDestination:async()=>{e.ADMIN_AI_CONTENT_ENABLED="false";return {id:"page",language:"km"}}}).tick();assert.equal(r.attempted,0)});

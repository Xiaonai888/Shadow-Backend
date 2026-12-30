import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveSellClaimReader} from './protectiveSellClaimReader.mjs';
const a='77777777-7777-4777-8777-777777777777',id='shd_'+'8'.repeat(32);
function setup(reply,enabled=()=>true){let calls=0;const q={from(v){assert.equal(v,'binance_bot_demo_dispatch_claim');return q},select(){return q},eq(k,v){assert.equal(k,'order_id');assert.equal(v,id);return q},async maybeSingle(){calls++;return typeof reply==='function'?reply():reply}};return {read:createProtectiveSellClaimReader({client:{schema(v){assert.equal(v,'public');return q}},enabled}),calls:()=>calls};}
test('explicit absence',async()=>assert.equal(await setup({data:null}).read(a,id),null));
test('exact claim',async()=>assert.deepEqual(await setup({data:{order_id:id,account_id:a}}).read(a,id),{order_id:id,account_id:a}));
for(const reply of [{error:{},data:null},{},{data:undefined},{data:{order_id:id,account_id:'wrong'}},{data:{order_id:'wrong',account_id:a}}])test('reject '+JSON.stringify(reply),async()=>assert.rejects(setup(reply).read(a,id)));
test('disabled avoids read',async()=>{const s=setup({data:null},()=>false);await assert.rejects(s.read(a,id));assert.equal(s.calls(),0)});
test('stop during read',async()=>{let on=true;const s=setup(()=>{on=false;return {data:null}},()=>on);await assert.rejects(s.read(a,id))});
test('transport error',async()=>assert.rejects(setup(()=>{throw Error('timeout')}).read(a,id)));

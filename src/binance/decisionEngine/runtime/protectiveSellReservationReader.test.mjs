import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveSellReservationReader as create} from './protectiveSellReservationReader.mjs';
const account='77777777-7777-4777-8777-777777777777';
const order='shd_'+'8'.repeat(32);
const symbol='SOLUSDT';
const row={id:order,account_id:account,symbol,side:'SELL',state:'RESERVED'};
function fixture({data=row,error=null,gate=()=>true}={}){
 const calls=[];
 const client={schema(schema){calls.push(['schema',schema]);return {from(table){calls.push(['from',table]);return {select(columns){calls.push(['select',columns]);return {eq(key,value){calls.push(['eq',key,value]);return {async maybeSingle(){return {data,error};}};}};}};}};}};
 return {read:create({client,enabled:gate}),calls};
}
test('default off never opens a database connection',async()=>{
 const x=fixture({gate:()=>false});
 await assert.rejects(x.read(account,order,symbol),/READ_BLOCKED/);
 assert.deepEqual(x.calls,[]);
});
test('valid scoped pending SELL returns immutable observation',async()=>{
 const x=fixture();const result=await x.read(account,order,symbol);
 assert.deepEqual(result,row);assert.equal(Object.isFrozen(result),true);
 assert.deepEqual(x.calls,[['schema','public'],['from','binance_bot_order_reservations'],
  ['select','id,account_id,symbol,side,state'],['eq','id',order]]);
});
test('UNKNOWN pending SELL requires reconciliation and is observable',async()=>{
 assert.equal((await fixture({data:{...row,state:'UNKNOWN'}}).read(account,order,symbol)).state,'UNKNOWN');
});
test('incorrect ownership, symbol, side or terminal state all fail closed',async()=>{
 for(const data of [null,{...row,account_id:'88888888-8888-4888-8888-888888888888'},
  {...row,symbol:'BTCUSDT'},{...row,side:'BUY'},
  {...row,state:'RECONCILED'},{...row,id:'shd_'+'7'.repeat(32)}]){
  await assert.rejects(fixture({data}).read(account,order,symbol),/SCOPE_MISMATCH/);
 }
});
test('database errors and missing data never masquerade as successful read',async()=>{
 await assert.rejects(fixture({error:{message:'not authorized'}}).read(account,order,symbol),/UNVERIFIED/);
 const read=create({client:{schema(){return {from(){return {select(){return {eq(){return {maybeSingle:async()=>({})};}};}};}};}},enabled:()=>true});
 await assert.rejects(read(account,order,symbol),/UNVERIFIED/);
});
test('invalid input never opens database',async()=>{
 const x=fixture();
 for(const args of [['uppercase',order,symbol],[account,'other',symbol],[account,order,'BTC/USDT']])
  await assert.rejects(x.read(...args),/READ_BLOCKED/);
 assert.equal(x.calls.length,0);
});
test('revocation during read suppresses stale database answer',async()=>{
 let active=true,finish;
 const client={schema(){return {from(){return {select(){return {eq(){return {
  maybeSingle:()=>new Promise(resolve=>{finish=resolve;})
 };}};}};}};}};
 const read=create({client,enabled:()=>active});const task=read(account,order,symbol);
 active=false;finish({data:row,error:null});
 await assert.rejects(task,/UNVERIFIED/);
});
test('constructor rejects malformed dependencies',()=>{
 assert.throws(()=>create({}),/INVALID_SELL_RESERVATION_READER/);
 assert.throws(()=>create({client:{schema(){}} ,enabled:true}),/INVALID_SELL_RESERVATION_READER/);
});

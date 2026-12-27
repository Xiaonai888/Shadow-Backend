import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitTrustedScopeReader} from './protectiveExitTrustedScopeReader.mjs';

const account='11111111-1111-4111-8111-111111111111';
const scope={accountId:account,reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
const defer=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release};};
function mock({stateRows=[{reservation_id:scope.reservationId,account_id:account,symbol:scope.symbol}],
  active=account,connected=true,readerStatus='ARMED_SNAPSHOT'}={}){
 let current=active,calls=[];
 const client={schema(s){assert.equal(s,'public');return {from(table){
  const filters=[];const q={select(cols){calls.push([table,cols]);return q;},
   eq(k,v){filters.push([k,v]);return q;},limit(n){assert.ok(n<=2);return q;},
   then(resolve,reject){return Promise.resolve({data:stateRows,error:null}).then(resolve,reject);},
   async maybeSingle(){if(table==='binance_bot_active_account')return {data:{account_id:current},error:null};
    if(table==='binance_bot_accounts')return {data:{id:account,connected},error:null};
    throw Error('UNKNOWN_TABLE');}};return q;}}}};
 let stateRead=0;
 const reader={async read(s){stateRead++;return {...s,status:readerStatus,researchOnly:true,executionAllowed:false};}};
 return {client,reader,calls,getStateRead:()=>stateRead,setActive:x=>{current=x;}};
}
const build=(m,extra={})=>createProtectiveExitTrustedScopeReader({client:m.client,reader:m.reader,
 accountId:account,enabled:()=>true,isolatedStaging:()=>true,clock:()=>600100,...extra});

test('default disabled does not query database',async()=>{const m=mock();const r=createProtectiveExitTrustedScopeReader({client:m.client,reader:m.reader,accountId:account,clock:()=>600100});assert.equal(await r.read(600000),null);assert.deepEqual(m.calls,[]);});
test('one active owned, armed, scoped position becomes read-only scope',async()=>{const m=mock(),r=build(m);assert.deepEqual(await r.read(600000),scope);assert.equal(m.getStateRead(),1);assert.equal(m.calls.filter(x=>x[0]==='binance_bot_protective_state').length,1);assert.equal(r.diagnostics().lastStatus,'SCOPE_VERIFIED');});
test('missing, multiple, malformed or foreign position denied',async()=>{for(const rows of [[],[scope,scope], [{reservation_id:'bad',account_id:account,symbol:scope.symbol}], [{reservation_id:scope.reservationId,account_id:'other',symbol:scope.symbol}]]){const m=mock({stateRows:rows});assert.equal(await build(m).read(600000),null);assert.equal(m.getStateRead(),0);}});
test('inactive account and disconnected account block before listing positions',async()=>{for(const values of [{active:'22222222-2222-4222-8222-222222222222'},{connected:false}]){const m=mock(values);assert.equal(await build(m).read(600000),null);assert.equal(m.calls.some(x=>x[0]==='binance_bot_protective_state'),false);}});
test('snapshot must be armed and non-executable',async()=>{for(const status of ['NOT_BOUND','REARM_REQUIRED','EXIT_PENDING','CONTROL_BLOCKED']){const m=mock({readerStatus:status});assert.equal(await build(m).read(600000),null);assert.equal(m.getStateRead(),1);}});
test('active account switch after first database reads denied',async()=>{const m=mock();m.reader.read=async s=>{m.setActive('22222222-2222-4222-8222-222222222222');return {...s,status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:false};};assert.equal(await build(m).read(600000),null);});
test('invalid slot or stale slot has zero reads',async()=>{for(const slot of [-1,1234,300000,NaN]){const m=mock();assert.equal(await build(m).read(slot),null);assert.equal(m.calls.length,0);}});
test('elapsed duration or crossed tick boundary denies stale snapshot',async()=>{let now=600100;const m=mock();m.reader.read=async s=>{now=604000;return {...s,status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:false};};assert.equal(await build(m,{clock:()=>now}).read(600000),null);});
test('singleflight during durable read, close drains and is terminal',async()=>{const gate=defer();const m=mock();m.reader.read=async s=>{await gate.promise;return {...s,status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:false};};const r=build(m);const inFlight=r.read(600000);await new Promise(x=>setImmediate(x));assert.equal(r.diagnostics().inFlight,true);assert.equal(await r.read(600000),null);const closing=r.close();gate.release();assert.equal(await inFlight,null);await closing;assert.equal(await r.read(600000),null);assert.equal(r.diagnostics().closed,true);});
test('dependency failures and throwing enable flags fail closed',async()=>{const m=mock();assert.throws(()=>build(m,{accountId:'bad'}),/INVALID_TRUSTED/);const r=build(m,{enabled(){throw Error('private');}});assert.equal(await r.read(600000),null);assert.deepEqual(m.calls,[]);});

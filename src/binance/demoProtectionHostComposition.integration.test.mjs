import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectionHostComposition} from './demoProtectionHostComposition.mjs';
test('authorized fixed preview reads one scoped snapshot and no market on NOT_FOUND',async()=>{
 const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'b'.repeat(32),symbol:'BTCUSDT'};
 let reads=0,quotes=0;const now=100000;
 const client={schema(name){assert.equal(name,'public');return {async rpc(name,args){reads++;assert.equal(name,'binance_bot_demo_protection_snapshot');assert.deepEqual(args,{p_account:scope.accountId,p_entry:scope.reservationId,p_symbol:scope.symbol});return {data:{...scope,status:'NOT_FOUND',mode:'SPOT_DEMO',researchOnly:true,executionAllowed:false,at:now},error:null};}};}};
 const h=createDemoProtectionHostComposition({client,authorize:s=>s.accountId===scope.accountId,fetcher:()=>{quotes++;throw Error('UNEXPECTED');},clock:()=>now,env:{BINANCE_DEMO_PROTECTION_PREVIEW:'true'}});
 assert.deepEqual(await h.inspect(scope),{status:'NOT_FOUND',researchOnly:true,executionAllowed:false});assert.equal(reads,1);assert.equal(quotes,0);
 assert.equal((await h.inspect(scope)).status,'COOLDOWN');assert.equal(reads,1);
});

import test from 'node:test';import assert from 'node:assert/strict';import {createCentralRecovery} from './centralRecovery.mjs';
const row={id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',side:'BUY'};
test('each failed stage prevents every subsequent stage',async()=>{
 const stages=['accounting','ingest','verify','release'];const success=['ACCOUNTED','RECORDED','VERIFIED','RELEASED'];
 for(let fail=0;fail<4;fail++){const calls=[];const f=i=>async()=>{calls.push(stages[i]);return {status:i===fail?'UNKNOWN':success[i]};};const r=createCentralRecovery({store:{pending:async()=>[row]},accounting:{run:f(0)},ingest:{run:f(1)},verify:f(2),release:f(3)});assert.deepEqual(await r.run(),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});assert.deepEqual(calls,stages.slice(0,fail+1));}
});

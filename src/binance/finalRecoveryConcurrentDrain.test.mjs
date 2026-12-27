import test from 'node:test';import assert from 'node:assert/strict';import {createCentralRecovery} from './centralRecovery.mjs';
test('concurrent empty recovery shares read and cooldown',async()=>{
 let reads=0,now=600000,release;const hold=new Promise(r=>release=r);
 const forbidden=()=>assert.fail('unexpected mutation');const r=createCentralRecovery({clock:()=>now,store:{pending:async()=>{reads++;await hold;return [];}},accounting:{run:forbidden},ingest:{run:forbidden},verify:forbidden,release:forbidden});
 const requests=Array.from({length:20},()=>r.run());release();for(const result of await Promise.all(requests))assert.deepEqual(result,{status:'CLEAR',executionAllowed:false});assert.equal(reads,1);now+=299999;await r.run();assert.equal(reads,1);now++;await r.run();assert.equal(reads,2);
});

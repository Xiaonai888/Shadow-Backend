import test from 'node:test';import assert from 'node:assert/strict';import {createDurablePendingReader} from './demoDurablePendingReader.mjs';
const client=(data,error)=>({schema:()=>({from:()=>({select:()=>({in:()=>({limit:async()=>({data,error})})})})})});
test('empty is clear',async()=>assert.equal(await createDurablePendingReader(client([]))(),'CLEAR'));
test('pending survives restart',async()=>assert.equal(await createDurablePendingReader(client([{id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',state:'UNKNOWN'}]))(),'HELD'));
test('invalid and unavailable fail closed',async()=>{for(const c of [client([{}]),client([],true),client([{},{}])])await assert.rejects(createDurablePendingReader(c));});

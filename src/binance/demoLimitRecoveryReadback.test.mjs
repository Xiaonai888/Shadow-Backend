import test from 'node:test';import assert from 'node:assert/strict';import {createDemoLimitRecoveryReadback} from './demoLimitRecoveryReadback.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
const row={id,account_id:accountId,side:'BUY',state:'RECONCILED'};
const client=data=>({schema:()=>({from:()=>({select:()=>({eq:()=>({eq:()=>({limit:async()=>({data})})})})})})});
test('exact durable state observed',async()=>assert.equal(await createDemoLimitRecoveryReadback(client([row]))({accountId,id}),'RECONCILED'));
for(const rows of [[],[row,row],[{...row,side:'SELL'}],[{...row,account_id:'wrong'}]])test('invalid readback denied '+JSON.stringify(rows),async()=>assert.equal(await createDemoLimitRecoveryReadback(client(rows))({accountId,id}),'UNAVAILABLE'));

import test from 'node:test';import assert from 'node:assert/strict';import {createDemoDatabasePolicyReader} from './demoDatabasePolicyReader.mjs';
test('wrong scope does not query database',async()=>{const read=createDemoDatabasePolicyReader({accountId:'a',client:{rpc(){assert.fail('unexpected RPC');}}});await assert.rejects(read({accountId:'b',ledgerAt:100}));});

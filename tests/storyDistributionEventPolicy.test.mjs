import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDistributionBatch} from '../src/services/storyDistributionEventPolicy.service.js';
const event = {storyId:'12345678-1234-4123-8123-123456789abc',action:'impression',section:'you_might_like'};
test('deduplicates identical events',()=>assert.equal(normalizeDistributionBatch([event,event]).length,1));
test('click and impression remain separate',()=>assert.equal(normalizeDistributionBatch([event,{...event,action:'click'}]).length,2));
test('rejects view and read',()=>{for(const action of ['view','read']) assert.throws(()=>normalizeDistributionBatch([{...event,action}]));});
test('rejects malformed or oversized batches',()=>{for(const input of [null,[],Array(101).fill(event),[{...event,storyId:'bad'}],[{...event,section:'other'}]]) assert.throws(()=>normalizeDistributionBatch(input));});

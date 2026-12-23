import test from 'node:test'
import assert from 'node:assert/strict'
import {createCohortPreviewReader} from '../src/services/storyDistributionCohortPreviewCache.service.js'
const q={day:'2026-12-22',storyId:'00000000-0000-4000-8000-000000000001'}
test('single flight and cache expiry',async()=>{let calls=0,t=0;const read=createCohortPreviewReader(async()=>++calls,()=>t);assert.deepEqual(await Promise.all([read(q),read(q)]),[1,1]);assert.equal(await read(q),1);t=900000;assert.equal(await read(q),2)})
test('invalid id rejected',async()=>{const read=createCohortPreviewReader(async()=>1);await assert.rejects(read({...q,storyId:'bad'}))})

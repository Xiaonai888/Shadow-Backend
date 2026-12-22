import test from 'node:test';import assert from 'node:assert/strict';import {createKnowledgeWorkGuard} from '../src/services/shadowAi/knowledge/shadowKnowledgeWorkGuard.js';
test('reject concurrent work and release',async()=>{const g=createKnowledgeWorkGuard();let resolve;const p=g.run(()=>new Promise(r=>resolve=r));await assert.rejects(g.run(()=>1),{statusCode:429});resolve(2);assert.equal(await p,2);assert.equal(await g.run(()=>3),3)});
test('release after error',async()=>{const g=createKnowledgeWorkGuard();await assert.rejects(g.run(()=>{throw Error('fail')}));assert.equal(g.active,0)});

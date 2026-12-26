import test from 'node:test';import assert from 'node:assert/strict';import {advise} from './aiAdvisor.js';import {createProblemMemory} from './problemMemory.service.js';import {normalizeIssue} from './problemMemory.js';
const issue={id:'decline_active_readers',metric:'active_readers',current:60,previous:100};const report={period:'daily',end:'2026-12-25',diagnosis:{issues:[issue]}};
test('priority derived',()=>assert.equal(normalizeIssue(issue).priority,'high'));
test('advisor requires approval',()=>{const a=advise(report)[0];assert.equal(a.requires_approval,true);assert.equal(a.cause,null)});
test('invalid metric rejected',()=>assert.throws(()=>normalizeIssue({...issue,metric:'secret'})));
test('bounded write',async()=>{const m=createProblemMemory({db:{rpc:async(name,args)=>{assert.equal(args.p_rows[0].key,'daily:decline_active_readers');return {data:1}}}});assert.equal(await m.observe(report),1)});
test('empty no call',async()=>assert.equal(await createProblemMemory({db:{rpc:()=>assert.fail()}}).observe({...report,diagnosis:{issues:[]}}),0));
test('duplicate rejected',async()=>assert.rejects(createProblemMemory({db:{rpc:()=>assert.fail()}}).observe({...report,diagnosis:{issues:[issue,issue]}})));
test('db error visible',async()=>assert.rejects(createProblemMemory({db:{rpc:async()=>({error:{code:'42501'}})}}).observe(report),e=>e.code==='GROWTH_MEMORY_WRITE_FAILED' && e.dbCode==='42501'));

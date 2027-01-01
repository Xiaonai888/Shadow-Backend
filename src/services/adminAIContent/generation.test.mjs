import test from 'node:test';import assert from 'node:assert/strict';
import {createGenerationService} from './generationService.js';import {generationPrompt} from './generationPrompt.js';
const id='12345678-1234-1234-1234-123456789abc',input={requestId:id,language:'km',categoryId:'LOVE_QUOTE'};
function setup(overrides={}){const calls=[];const deps={categories:{list:async()=>[{id:'LOVE_QUOTE',label:'Love Quotes',active:true}]},library:{create:async(p)=>{calls.push(p);return p}},budget:{reserve:async()=>({allowed:true}),finish:async(x)=>calls.push(x)},env:{ADMIN_AI_CONTENT_GENERATION_ENABLED:'true',ADMIN_AI_CONTENT_MODEL:'test',OPENAI_API_KEY:'fake'},fetchImpl:async()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({title:'a',caption:'b',body:'c'})}]}]})}),...overrides};return {calls,run:createGenerationService(deps)}}
test('five languages',()=>{for(const l of ['km','en','zh','ko','ja'])assert.ok(generationPrompt(l,{id:'LOVE_QUOTE',label:'Love'}).instructions)});
test('disabled by default',async()=>{await assert.rejects(setup({env:{}}).run(id,input),/DISABLED/)});
test('budget denial before provider',async()=>{await assert.rejects(setup({budget:{reserve:async()=>({allowed:false}),finish:async()=>{}},fetchImpl:()=>assert.fail()}).run(id,input),/BUDGET_DENIED/)});
test('AI source fixed and saved',async()=>{const {run,calls}=setup();await run(id,input);assert.equal(calls[0].source,'AI');assert.equal(calls[1].outcome,'ok')});
test('invalid output records error',async()=>{const {run,calls}=setup({fetchImpl:async()=>({ok:true,json:async()=>({status:'incomplete'})})});await assert.rejects(run(id,input),/INCOMPLETE/);assert.equal(calls[0].outcome,'error')});
test('inactive category rejected',async()=>{await assert.rejects(setup({categories:{list:async()=>[]}}).run(id,input),/INVALID_SCOPE/)});
test('source injection rejected',async()=>{await assert.rejects(setup().run(id,{...input,source:'MANUAL'}),/INVALID_INPUT/)});

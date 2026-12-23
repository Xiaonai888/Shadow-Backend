import test from 'node:test';
import assert from 'node:assert/strict';
import {createJobLeaseRunner} from '../src/services/storyDistributionJobLeaseCore.service.js';
for(const [name,claimed,result,finished,expected,calls] of [
 ['success',true,{ok:true},true,true,1],
 ['already claimed',false,{ok:true},true,false,0],
 ['failed run',true,{ok:false},true,false,0],
 ['expired lease',true,{ok:true},false,false,1],
 ['disabled run',true,{ok:true,disabled:true},true,true,0],
])test(name,async()=>{let n=0;const run=createJobLeaseRunner({token:()=> 'token',claim:async()=>claimed,run:async()=>result,finish:async()=>{n++;return finished;}});assert.equal((await run('2026-12-22')).ok,expected);assert.equal(n,calls);});

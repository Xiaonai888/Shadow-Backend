import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExecutionTestPlan,executionTestFiles} from './demoExecutionFinalTestPlan.mjs';
import {executionFinalReport} from './demoExecutionFinalReport.mjs';
test('all ten expected files required',()=>{assert.equal(executionTestFiles.length,10);assert.equal(new Set(executionTestFiles).size,10);assert.equal(buildExecutionTestPlan(()=>true).ready,true)});
test('missing file blocks plan',()=>{const p=buildExecutionTestPlan(n=>n!==executionTestFiles[0]);assert.equal(p.ready,false);assert.deepEqual(p.missing,[executionTestFiles[0]])});
test('nonboolean evidence rejected',()=>assert.equal(buildExecutionTestPlan(()=>1).ready,false));
test('pass never authorizes execution',()=>{const r=executionFinalReport({plan:{ready:true},exitCode:0});assert.equal(r.offlineSuitePassed,true);for(const k of ['executionAllowed','productionWiringVerified','postgresConcurrencyVerified','testnetVerified'])assert.equal(r[k],false)});
test('failure, timeout, signal, missing files fail closed',()=>{for(const x of [{exitCode:1},{exitCode:null},{signal:'SIGTERM'},{error:new Error()},{plan:{ready:false}}])assert.equal(executionFinalReport({plan:{ready:true},exitCode:0,...x}).offlineSuitePassed,false)});

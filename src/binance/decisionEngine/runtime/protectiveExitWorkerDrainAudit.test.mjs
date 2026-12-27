import test from 'node:test';
import assert from 'node:assert/strict';
import {assessProtectiveExitWorkerDrain as audit} from './protectiveExitWorkerDrainAudit.mjs';
const fixture=()=>({stopped:true,researchOnly:true,executionAllowed:false,
 schedule:{running:false,inFlight:false,failedTicks:0,researchOnly:true,executionAllowed:false},
 protective:{stopped:true,inFlight:false,primaryCount:2,observedCount:1,researchOnly:true,executionAllowed:false},
 hook:{stopped:true,inFlight:false,attempted:1,completed:1,researchOnly:true,executionAllowed:false}});
function check(v,status){const r=audit(v);assert.equal(r.status,status);assert.equal(r.executionAllowed,false);assert.equal(r.submitAllowed,false);}
test('complete drain is read only',()=>check(fixture(),'DRAIN_CONFIRMED_RESEARCH_ONLY'));
test('running schedule blocks drain',()=>{const v=fixture();v.schedule.running=true;check(v,'DRAIN_NOT_CONFIRMED');});
test('in-flight hook blocks drain',()=>{const v=fixture();v.hook.inFlight=true;check(v,'DRAIN_NOT_CONFIRMED');});
test('unfinished primary blocks drain',()=>{const v=fixture();v.protective.inFlight=true;check(v,'DRAIN_NOT_CONFIRMED');});
test('unrevoked instance blocks drain',()=>{const v=fixture();v.protective.stopped=false;check(v,'DRAIN_NOT_CONFIRMED');});
test('executable spoof rejected',()=>{const v=fixture();v.protective.executionAllowed=true;check(v,'AUDIT_BOUNDARY_INVALID');});
test('untrusted counters rejected',()=>{const v=fixture();v.hook.completed=2;check(v,'AUDIT_COUNTERS_INVALID');});
test('invalid input rejected',()=>check(null,'AUDIT_INPUT_INVALID'));

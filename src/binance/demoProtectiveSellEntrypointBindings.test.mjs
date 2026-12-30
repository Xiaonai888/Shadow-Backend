import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectiveSellObservationHook} from './demoProtectiveSellObservationHook.mjs';
import {createDemoProtectiveSellEntrypointBindings} from './demoProtectiveSellEntrypointBindings.mjs';

const permissions = result => {
  for(const key of ['executionAllowed','reservationAllowed','submitAllowed','releaseAllowed','retryAllowed'])
    assert.equal(result[key],false,key);
  assert.equal(result.researchOnly,true);
  assert.equal(result.signal,null);
};
const mockClient = () => ({schema(){throw Error('DB_QUERY_FORBIDDEN');}});
const noSubmitter = hook => {
  assert.deepEqual(Object.keys(hook).sort(), ['diagnostics','drain','observe','revoke'].sort());
};

test('unsupplied readCandidate has no hook and no database reads',()=>{
  assert.equal(createDemoProtectiveSellEntrypointBindings({}),null);
  assert.equal(createDemoProtectiveSellEntrypointBindings({readCandidate:null}),null);
});
test('invalid trusted dependencies fail at construction',()=>{
  assert.throws(()=>createDemoProtectiveSellEntrypointBindings({readCandidate:()=>null}),/INVALID_SELL_ENTRYPOINT_BINDINGS/);
  assert.throws(()=>createDemoProtectiveSellEntrypointBindings({client:mockClient(),readCandidate:{}}),/INVALID_SELL_ENTRYPOINT_BINDINGS/);
  assert.throws(()=>createDemoProtectiveSellEntrypointBindings({client:mockClient(),readCandidate:()=>null,enabled:true}),/INVALID_SELL_ENTRYPOINT_BINDINGS/);
});
test('default off never reads candidate or database, even after observation',async()=>{
  const hook=createDemoProtectiveSellEntrypointBindings({client:mockClient(),readCandidate(){assert.fail('CANDIDATE_READ');}});
  noSubmitter(hook);
  const response=await hook.observe(10);permissions(response);
  assert.equal(response.status,'DISABLED_OR_BUSY');
  hook.revoke();await hook.drain();
  permissions(await hook.observe(11));
});
test('isolated recovery returns NO_CANDIDATE without reading the database',async()=>{
  let reads=0;
  const hook=createDemoProtectiveSellEntrypointBindings({client:mockClient(),readCandidate(){reads++;return null;},enabled:()=>true,isolatedStaging:()=>true});
  const result=await hook.observe(33);
  assert.equal(reads,1);assert.equal(result.status,'NO_CANDIDATE');permissions(result);
  hook.revoke();await hook.drain();
});
test('malformed read-only candidate cannot acquire SQL claim',async()=>{
  const hook=createDemoProtectiveSellEntrypointBindings({client:mockClient(),readCandidate:()=>({}),enabled:()=>true,isolatedStaging:()=>true});
  const result=await hook.observe(33);
  assert.equal(result.status,'INVALID_IDENTITY');permissions(result);
  hook.revoke();
});
test('observation adapter always returns strict non-executable contract and no signal',async()=>{
  let revoked=0;
  const hook=createDemoProtectiveSellObservationHook({hook:{observe:async()=>({status:'RECOVERY_LOOKUP_REQUIRED',executionAllowed:false,signal:{kind:'STOP_LOSS'}}),revoke(){revoked++;},async drain(){},diagnostics(){return {};}}});
  noSubmitter(hook);
  const r=await hook.observe(123);permissions(r);
  assert.equal(r.status,'RECOVERY_LOOKUP_REQUIRED');
  hook.revoke();await hook.drain();assert.equal(revoked,1);
  assert.equal((await hook.observe(125)).status,'DISABLED_OR_BUSY');
});
test('malicious inner hook cannot advertise execution or submit permission',async()=>{
  const hook=createDemoProtectiveSellObservationHook({hook:{observe:async()=>({status:'COMPLETE',executionAllowed:true,submitAllowed:true}),revoke(){},async drain(){},diagnostics(){return {};}}});
  const r=await hook.observe(1);permissions(r);assert.equal(r.status,'HELD_REVIEW_REQUIRED');
});
test('observation rejection/timeout preserves fail-closed output',async()=>{
  const hook=createDemoProtectiveSellObservationHook({hook:{observe:async()=>{throw Error('DB_UNAVAILABLE');},revoke(){},async drain(){},diagnostics(){throw Error('oops');}}});
  const r=await hook.observe(1);permissions(r);assert.equal(r.status,'MONITOR_UNAVAILABLE');
  assert.equal(hook.diagnostics().executionAllowed,false);
});
test('only one observation at a time, revoke during an observation suppresses result',async()=>{
  let complete;
  const hook=createDemoProtectiveSellObservationHook({hook:{observe:()=>new Promise(resolve=>{complete=resolve;}),revoke(){},async drain(){},diagnostics(){return {};}}});
  const first=hook.observe(1);
  assert.equal((await hook.observe(2)).status,'DISABLED_OR_BUSY');
  await Promise.resolve();
  hook.revoke();complete({status:'NO_CANDIDATE',executionAllowed:false});
  assert.equal((await first).status,'REVOKED');
  await hook.drain();
});

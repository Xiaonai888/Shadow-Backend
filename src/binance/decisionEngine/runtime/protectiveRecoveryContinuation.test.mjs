import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectiveRecoveryContinuation } from './protectiveRecoveryContinuation.mjs';
import { createProtectiveArmRevision } from './protectiveArmRevision.mjs';
import { createProtectiveExitFinalization } from './protectiveExitFinalization.mjs';

const accountId = '12345678-1234-1234-1234-123456789abc';
const reservationId = 'shd_' + 'a'.repeat(32);
const scope = {accountId, reservationId};
const calls = [];
function client(responses = {}) {
  return { schema(name) {
    assert.equal(name, 'public');
    return { async rpc(method, args) {
      calls.push({method, args});
      const response = responses[method];
      return typeof response === 'function' ? response(args) : response ?? {data:true};
    }};
  }};
}
const names = {
  verify:'binance_bot_verify_position_order',
  bind:'binance_bot_bind_protective_state',
  arm:'binance_bot_arm_protective_revision',
  finalize:'binance_bot_finalize_protective_exit',
};

test('verified BUY binds then arms in exact order; no order submit', async () => {
  calls.length = 0;
  const service = createProtectiveRecoveryContinuation({client:client(), enabled:()=>true});
  const outcome = await service.continueVerified({...scope,side:'BUY'});
  assert.deepEqual(outcome, {status:'POSITION_REVISION_ARMED_NOT_EXECUTABLE',executionAllowed:false});
  assert.deepEqual(calls.map(x=>x.method), [names.verify, names.bind, names.arm]);
  assert.deepEqual(calls[0].args, {p_account:accountId,p_reservation:reservationId});
  assert.deepEqual(calls[1].args, {p_account:accountId,p_reservation:reservationId});
  assert.deepEqual(calls[2].args, {p_account:accountId,p_entry:reservationId});
  assert.equal(service.run, undefined);
  assert.equal(service.submit, undefined);
});

test('verified SELL finalizes without rebinding, arming or submission', async () => {
  calls.length = 0;
  const outcome = await createProtectiveRecoveryContinuation({client:client(),enabled:()=>true})
    .continueVerified({...scope,side:'SELL'});
  assert.deepEqual(outcome,{status:'EXIT_ACCOUNTING_FINALIZED',executionAllowed:false});
  assert.deepEqual(calls.map(x=>x.method),[names.verify,names.finalize]);
  assert.deepEqual(calls[1].args,{p_account:accountId,p_exit:reservationId});
});

test('unverified ledger stops every write', async () => {
  calls.length=0;
  const c = client({[names.verify]:{data:false}});
  const outcome=await createProtectiveRecoveryContinuation({client:c,enabled:()=>true})
    .continueVerified({...scope,side:'BUY'});
  assert.equal(outcome.status,'LEDGER_VERIFICATION_REQUIRED');
  assert.deepEqual(calls.map(x=>x.method),[names.verify]);
});

test('failed binding stops arm', async () => {
  calls.length=0;
  const c=client({[names.bind]:{data:false}});
  const outcome=await createProtectiveRecoveryContinuation({client:c,enabled:()=>true})
    .continueVerified({...scope,side:'BUY'});
  assert.equal(outcome.status,'BINDING_REJECTED');
  assert.deepEqual(calls.map(x=>x.method),[names.verify,names.bind]);
});

test('RPC failure and false result never appear executable', async () => {
  for(const [factory,method] of [[createProtectiveArmRevision,names.arm],[createProtectiveExitFinalization,names.finalize]]){
    calls.length=0;
    const s=factory(client({[method]:{data:false}}));
    const denied=method===names.arm?await s.arm(scope):await s.finalize(scope);
    assert.equal(denied.executionAllowed,false);
    assert.match(denied.status,/REJECTED/);
    assert.deepEqual(calls.map(x=>x.method),[method]);
  }
});

test('invalid scope never calls database', async () => {
  calls.length=0;
  const service=createProtectiveRecoveryContinuation({client:client(), enabled:()=>true});
  for(const input of [{...scope,side:'HOLD'},{...scope,accountId:'wrong',side:'BUY'},{...scope,reservationId:'x',side:'SELL'}]) {
    assert.equal((await service.continueVerified(input)).status,'INVALID_SCOPE');
  }
  assert.equal(calls.length,0);
});

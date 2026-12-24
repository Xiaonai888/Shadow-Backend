import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountStore } from './accountStore.mjs';
import { createAccountManager } from './accountManager.mjs';
import { createAccountVault } from './accountVault.mjs';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

// A deterministic concurrent transport simulation, not a PostgreSQL test.
function serializedMockDatabase() {
  const records = new Map();
  let serial = Promise.resolve();
  const client = { schema: name => {
    assert.equal(name, 'public');
    return { rpc(fn, params) {
      assert.equal(fn, 'binance_bot_add_account');
      let release;
      const work = new Promise(resolve => release = resolve);
      const previous = serial;
      serial = work;
      return (async () => {
        await previous;
        try {
          if (records.size >= 10) return {data:null,error:{message:'ACCOUNT_LIMIT'}};
          if (records.has(params.p_id)) return {data:null,error:{message:'ACCOUNT_STORE_FAILED'}};
          records.set(params.p_id, params.p_credentials);
          return {data:true,error:null};
        } finally { release(); }
      })();
    } };
  } };
  return {client, records};
}

test('twelve concurrent account store instances cannot exceed ten in serialized RPC simulation', async () => {
  const db = serializedMockDatabase();
  const results = await Promise.allSettled(Array.from({length:12}, (_,i) =>
    createAccountStore(db.client).insert({ id:uuid(i+1), name:`Demo ${i}`, credentials:`sealed-${i}` })));
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 10);
  assert.equal(results.filter(x => x.status === 'rejected').length, 2);
  for (const item of results.filter(x => x.status === 'rejected')) {
    assert.match(item.reason.message, /^ACCOUNT_LIMIT$/);
  }
  assert.equal(db.records.size, 10);
});

test('manager prevents concurrent add while first Testnet probe is pending', async () => {
  let finishProbe;
  const pending = new Promise(resolve => finishProbe = resolve);
  let probes = 0, writes = 0;
  const manager = createAccountManager({
    vault:createAccountVault('bc'.repeat(32)),
    store:{ list:async()=>[], insert:async()=>{writes++;} },
    probe:async()=>{probes++; await pending; return true;},
  });
  const input = {name:'Demo',apiKey:'testkey',secret:'testsecret',environment:'SPOT_DEMO'};
  const first = manager.add(input);
  await assert.rejects(manager.add(input), /ACCOUNT_BUSY/);
  finishProbe();
  assert.equal((await first).environment, 'SPOT_DEMO');
  assert.equal(probes, 1);
  assert.equal(writes, 1);
});

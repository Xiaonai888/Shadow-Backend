import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountStore } from './accountStore.mjs';
import { createAccountManager } from './accountManager.mjs';
import { createAccountVault } from './accountVault.mjs';
import { createActiveAccount } from './activeAccount.mjs';

const account = { name: ' Spot Demo ', apiKey: 'synthetic_testnet_key', secret: 'synthetic_secret', environment: 'SPOT_DEMO' };

// Simulates only Supabase's transport contract. Database atomicity is tested
// separately in staging SQL 121, NOT established by this fake client.
function fakeClient() {
  const rows = [];
  let activeId = null;
  let pending = false;
  const calls = [];
  const rpc = async (name, params) => {
    calls.push(name);
    if (name === 'binance_bot_add_account') {
      if (rows.length >= 10) return { data: null, error: { message: 'ACCOUNT_LIMIT' } };
      rows.push({ id: params.p_id, name: params.p_name, connected: true, credentials: params.p_credentials });
      return { data: true, error: null };
    }
    if (name === 'binance_bot_select_account') {
      if (pending) return { data: null, error: { message: 'ACCOUNT_BUSY' } };
      const target = rows.find(r => r.id === params.p_id && r.connected && r.credentials);
      if (!target) return { data: null, error: { message: 'ACCOUNT_NOT_FOUND' } };
      activeId = target.id;
      return { data: activeId, error: null };
    }
    throw Error('UNEXPECTED_RPC');
  };
  const from = name => {
    assert.ok(['binance_bot_accounts', 'binance_bot_active_account'].includes(name));
    return {
      select(columns) {
        if (name === 'binance_bot_active_account') {
          assert.equal(columns, 'account_id');
          return { eq(key, value) {
            assert.equal(key, 'singleton'); assert.equal(value, true);
            return { async maybeSingle() { return { data: { account_id: activeId }, error: null }; } };
          } };
        }
        assert.equal(columns, 'id,name,connected');
        return { order(key) {
          assert.equal(key, 'created_at');
          return { async limit(value) { assert.equal(value, 10); return { data: rows.map(({id,name,connected}) => ({id,name,connected})), error: null }; } };
        } };
      },
      update(patch) {
        assert.deepEqual(patch, { connected: false, credentials: null });
        return { eq(key, value) {
          assert.equal(key, 'id');
          return { async select(column) {
            assert.equal(column, 'id');
            if (pending) return { data: null, error: {message: 'ACCOUNT_BUSY'} };
            const found = rows.find(r => r.id === value);
            if (!found) return { data: [], error: null };
            Object.assign(found, patch);
            return { data: [{ id: value }], error: null };
          } };
        } };
      },
    };
  };
  return { rows, calls, get activeId() { return activeId; }, set pending(value) { pending = value; }, schema(name) { assert.equal(name, 'public'); return { rpc, from }; } };
}

test('add -> bounded list -> active select -> disconnect is demo-only and never returns credentials', async () => {
  const client = fakeClient();
  const store = createAccountStore(client);
  const vault = createAccountVault('a4'.repeat(32));
  const manager = createAccountManager({ store, vault, probe: async () => true });
  const active = createActiveAccount({ store });
  const created = await manager.add(account);
  assert.deepEqual(Object.keys(created).sort(), ['connected', 'environment', 'id', 'name']);
  assert.equal(created.name, 'Spot Demo');
  assert.equal(created.environment, 'SPOT_DEMO');
  assert.equal(client.rows.length, 1);
  assert.ok(!client.rows[0].credentials.includes(account.secret));
  assert.deepEqual(vault.open(created.id, client.rows[0].credentials), {apiKey:account.apiKey,secret:account.secret});
  assert.equal((await manager.list())[0].credentials, undefined);
  assert.deepEqual(await active.select(created.id), {id: created.id});
  assert.deepEqual(await active.current(), {id: created.id});
  await manager.disconnect(created.id);
  assert.deepEqual(await active.current(), {id:null});
  assert.equal(client.rows[0].credentials, null);
  assert.deepEqual(client.calls, ['binance_bot_add_account','binance_bot_select_account']);
});

test('failed account select never replaces the prior active selection', async () => {
  const client = fakeClient();
  const store = createAccountStore(client);
  const manager = createAccountManager({ store, vault:createAccountVault('a4'.repeat(32)), probe:async()=>true });
  const active = createActiveAccount({ store });
  const first = await manager.add(account);
  await active.select(first.id);
  client.pending = true;
  await assert.rejects(active.select(first.id), /ACCOUNT_BUSY/);
  assert.equal(client.activeId, first.id);
  await assert.rejects(manager.disconnect(first.id), /ACCOUNT_BUSY/);
  assert.equal(client.rows[0].connected, true);
});

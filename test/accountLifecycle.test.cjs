const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccountLifecycleService } = require('../src/services/accountLifecycle.service.cjs');
const { createAccountLifecycleGuard } = require('../src/middleware/accountLifecycleGuard.cjs');
const { createDeletedAccountsRouter } = require('../src/routes/deletedAccounts.routes.cjs');
const userId = 'aabbccdd-1234-5678-9abc-aabbccddeeff';

function service(response, calls = []) {
    return createAccountLifecycleService({ rpc: async (name, args) => { calls.push({ name, args }); return response; } });
}

test('guard allows verified active accounts', async () => {
    const guard = createAccountLifecycleGuard({ lifecycle: service({ data: true }), getVerifiedUserId: req => req.user.id });
    await guard.assertAccess(userId);
});

test('guard denies blocked accounts and fails closed on RPC failure', async () => {
    for (const [response, status] of [[{ data: false }, 403], [{ error: { code: 'XX000' } }, 503], [{ data: null }, 503]]) {
        const guard = createAccountLifecycleGuard({ lifecycle: service(response), getVerifiedUserId: req => req.user.id });
        await assert.rejects(guard.assertAccess(userId), { status });
    }
});

test('list sends expected arguments and rejects invalid input', async () => {
    const calls = [];
    const lifecycle = service({ data: { items: [], total: 0 } }, calls);
    await lifecycle.list({ page: '2', status: 'recoverable' });
    assert.deepEqual(calls[0], { name: 'shadow_deleted_accounts_list_v2', args: { p_search: '', p_page: 2, p_status: 'recoverable', p_date_from: null, p_date_to: null } });
    await assert.rejects(lifecycle.list({ page: 0 }), { status: 400 });
});

test('restore uses verified actor and handles expired record', async () => {
    const calls = [];
    const lifecycle = service({ data: 1 }, calls);
    assert.deepEqual(await lifecycle.restore('1', 'admin-1'), { restored: true, record_id: '1' });
    assert.deepEqual(calls[0].args, { p_record_id: '1', p_admin_id: 'admin-1' });
    await assert.rejects(lifecycle.restore('1', ''), { status: 403 });
    await assert.rejects(service({ error: { code: 'P0001' } }).restore('1', 'admin-1'), { status: 409 });
});

test('router exposes only list, details and permission-gated restore', () => {
    const registrations = [];
    const router = {};
    for (const verb of ['use', 'get', 'post']) router[verb] = (...args) => registrations.push([verb, ...args]);
    const requireAdmin = () => {};
    const requireRecoveryPermission = () => {};
    createDeletedAccountsRouter({ express: { Router: () => router }, lifecycle: service({ data: null }), requireAdmin, requireRecoveryPermission, getVerifiedAdminId: () => 'admin-1' });
    assert.ok(registrations.every(registration => registration.includes(requireAdmin)), 'every route must require admin');
    assert.deepEqual(registrations.filter(x => x[0] !== 'use').map(x => x.slice(0, 2)), [['get', '/'], ['get', '/:recordId'], ['post', '/:recordId/restore']]);
    const restoreRoute = registrations.find(x => x[0] === 'post');
    assert.ok(restoreRoute.includes(requireRecoveryPermission));
    assert.ok(restoreRoute.indexOf(requireAdmin) < restoreRoute.indexOf(requireRecoveryPermission));
});


test('GET access cache dedupes concurrent and repeated calls, expires after two seconds', async () => {
    let clock = 100000;
    const calls = [];
    const lifecycle = createAccountLifecycleService({ rpc: async (name, args) => {
        calls.push({name, args});
        await Promise.resolve();
        return {data: true};
    } }, { now: () => clock });
    assert.deepEqual(await Promise.all(Array.from({length: 20}, () => lifecycle.canAccessCached(userId))), Array(20).fill(true));
    assert.equal(calls.length, 1);
    assert.equal(await lifecycle.canAccessCached(userId), true);
    assert.equal(calls.length, 1);
    clock += 2001;
    assert.equal(await lifecycle.canAccessCached(userId), true);
    assert.equal(calls.length, 2);
});

test('GET denied access is not cached, and a later fresh denial clears a positive read cache', async () => {
    let status = true, calls = 0;
    const lifecycle = createAccountLifecycleService({ rpc: async () => { calls++; return {data: status}; } });
    assert.equal(await lifecycle.canAccessCached(userId), true);
    assert.equal(await lifecycle.canAccessCached(userId), true);
    assert.equal(calls, 1);
    status = false;
    assert.equal(await lifecycle.canAccess(userId), false);
    assert.equal(await lifecycle.canAccessCached(userId), false);
    assert.equal(await lifecycle.canAccessCached(userId), false);
    assert.equal(calls, 4);
});

test('failed GET access checks fail closed, are never cached, and can retry', async () => {
    let calls = 0;
    const lifecycle = createAccountLifecycleService({ rpc: async () => {
        calls++;
        return calls === 1 ? {error: {code: 'XX000'}} : {data: true};
    } });
    await assert.rejects(lifecycle.canAccessCached(userId), {status: 503});
    assert.equal(await lifecycle.canAccessCached(userId), true);
    assert.equal(calls, 2);
});

test('guard checks POST directly but can cache GET after verified identity', async () => {
    let fresh = 0, cached = 0;
    const lifecycle = {
        async canAccess() { fresh++; return true; },
        async canAccessCached() { cached++; return true; },
    };
    const guard = createAccountLifecycleGuard({lifecycle, getVerifiedUserId: req => req.user.id});
    const response = {status(){return this;},json(){return this;}};
    let nextCount = 0;
    await guard.middleware({method:'GET',user:{id:userId}},response,()=>nextCount++);
    await guard.middleware({method:'POST',user:{id:userId}},response,()=>nextCount++);
    assert.equal(cached, 1);
    assert.equal(fresh, 1);
    assert.equal(nextCount, 2);
});

test('restore invalidates cached permissions, without caching negative access', async () => {
    let calls = 0;
    const lifecycle = createAccountLifecycleService({rpc: async (name)=>{
        if (name === 'shadow_reader_account_access') { calls++; return {data: true}; }
        return {data: 1};
    }});
    await lifecycle.canAccessCached(userId);
    await lifecycle.restore('1', 'admin-1');
    await lifecycle.canAccessCached(userId);
    assert.equal(calls, 2);
});

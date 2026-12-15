import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveChatStoryEpisodeRecord } from '../services/chatStoryEpisodePersistence.service.js'
const id = '12345678-1234-4234-8234-123456789abc'
const story = { id: '12345678-1234-4234-8234-123456789abd' }
const userId = '12345678-1234-4234-8234-123456789abe'
const version = '2026-12-15T12:00:00+00:00'
const row = { id, status: 'ready', episode_number: 5, updated_at: version }
const fields = { title: 'Episode', content: '{}', character_count: 1, word_count: 1, page_count: 0 }
function setup({ prior = row, updated = row, rpc = { ok: true, episode: row }, rpcError } = {}) {
  const calls = [], logs = []
  const client = { rpc: async (name, args) => { calls.push(['rpc', name, args]); return { data: rpc, error: rpcError } }, from(table) {
    let write = false
    const q = { select() { return q }, eq(...a) { calls.push(['eq', ...a]); return q }, is(...a) { calls.push(['is', ...a]); return q }, update(p) { write = true; calls.push(['update', p]); return q }, async maybeSingle() { return { data: write ? updated : prior, error: null } } }
    calls.push(['from', table]); return q
  } }
  return { calls, logs, run: (body) => saveChatStoryEpisodeRecord({ supabase: client, story, userId, body, contentFields: fields, logger: { warn: (...a) => logs.push(a) } }) }
}
test('create uses one atomic RPC and stable id', async () => { const s=setup(); const r=await s.run({client_episode_id:id}); assert.equal(r.status,201); assert.equal(s.calls.length,1); assert.equal(s.calls[0][2].p_client_episode_id,id) })
test('replay returns 200', async () => { const s=setup({rpc:{ok:true,replayed:true,episode:row}}); assert.equal((await s.run({client_episode_id:id})).status,200) })
test('published replay rejected', async () => { const s=setup({rpc:{ok:true,episode:{...row,status:'published'}}}); assert.equal((await s.run({client_episode_id:id})).status,409) })
test('deleted draft id rejected and logged', async () => { const s=setup({rpc:{ok:false,code:'EPISODE_CREATE_ID_DELETED'}}); assert.equal((await s.run({client_episode_id:id})).body.code,'EPISODE_CREATE_ID_DELETED'); assert.equal(s.logs.length,1) })
test('mixed modes rejected before DB', async () => { const s=setup(); assert.equal((await s.run({episode_id:id,client_episode_id:id})).status,400); assert.equal(s.calls.length,0) })
test('invalid UUID rejected', async () => { const s=setup(); assert.equal((await s.run({episode_id:'wrong'})).status,400); assert.equal(s.calls.length,0) })
test('new checkpoint blocked', async () => { const s=setup(); assert.equal((await s.run({checkpoint:true})).status,400); assert.equal(s.calls.length,0) })
test('update requires version', async () => { const s=setup(); assert.equal((await s.run({episode_id:id})).body.code,'CHAT_EP_VERSION_REQUIRED'); assert.ok(!s.calls.some(a=>a[0]==='update')) })
test('stale update never writes', async () => { const s=setup(); assert.equal((await s.run({episode_id:id,expected_updated_at:'old'})).body.code,'DRAFT_VERSION_CONFLICT'); assert.ok(!s.calls.some(a=>a[0]==='update')) })
test('deleted update rejected', async () => { const s=setup({prior:{...row,deleted_at:version}}); assert.equal((await s.run({episode_id:id,expected_updated_at:version})).body.code,'EPISODE_DELETED') })
test('missing update rejected', async () => { const s=setup({prior:null}); assert.equal((await s.run({episode_id:id,expected_updated_at:version})).status,404) })
test('update keeps number and status unchanged', async () => { const s=setup(); assert.equal((await s.run({episode_id:id,expected_updated_at:version})).status,200); const p=s.calls.find(a=>a[0]==='update')[1]; assert.ok(!('episode_number' in p)); assert.ok(!('status' in p)); assert.ok(s.calls.some(a=>a[0]==='eq'&&a[1]==='updated_at'&&a[2]===version)) })
test('concurrent update CAS rejected', async () => { const s=setup({updated:null}); assert.equal((await s.run({episode_id:id,expected_updated_at:version})).status,409) })
test('RPC failure surfaced, no fallback insert', async () => { const s=setup({rpcError:new Error('RPC unavailable')}); await assert.rejects(s.run({client_episode_id:id}), /RPC unavailable/); assert.equal(s.calls.length,1) })

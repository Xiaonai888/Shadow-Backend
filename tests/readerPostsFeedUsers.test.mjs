import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Exercise the real feed controller, candidate cache and Echo counts without credentials.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'reader-feed-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const name of ['controllers', 'services', 'config']) await mkdir(join(dir, name))
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  for (const file of ['controllers/readerPosts.controller.js', 'services/readerPostsFeedCandidateCache.service.js', 'services/echoV2Counts.service.js']) {
    await copyFile(new URL('../src/' + file, import.meta.url), join(dir, file))
  }
  await writeFile(join(dir, 'config/supabase.js'), 'export const supabase = {}')
  for (const [name, fn] of Object.entries({
    readerPostPrivacy: 'getPrivateReaderOwnerIds',
    contentVersion: 'bumpContentVersions',
    readerPostTagMentionLinks: 'syncReaderPostTagMentionLinks',
    mediaStoragePolicy: 'assertR2MediaReference',
    trafficDiagnostic: 'markRequestDiagnostic',
  })) {
    await writeFile(join(dir, 'services', name + '.service.js'),
      'export function ' + fn + '() {' + (name === 'trafficDiagnostic' ? '' : 'throw Error("unexpected service")') + '}')
  }
  const load = path => import(pathToFileURL(join(dir, path)).href)
  const { supabase } = await load('config/supabase.js')
  const { getReaderPostsFeed, getMyReaderPosts } = await load('controllers/readerPosts.controller.js')
  const cache = await load('services/readerPostsFeedCandidateCache.service.js')
  const tables = {
    reader_posts: [post(1, 'owner'), post(2, 'owner')],
    users: [user('owner')],
    chat_blocks: [], reader_blocked_author_pages: [], user_follows: [],
    social_echoes: [], social_echoes_v2: [], social_echo_reader_posts_v2: [],
    reader_post_reactions: [], saved_posts: [],
  }
  const calls = []
  supabase.from = table => {
    const filters = []
    let fields, limit = Infinity
    return {
      select(value) { fields = value.split(/,\s*/); return this },
      eq(k, v) { filters.push(row => row[k] === v); return this },
      is(k, v) { return this.eq(k, v) },
      in(k, ids) { filters.push(row => ids.includes(row[k])); return this },
      lte(k, value) { filters.push(row => row[k] <= value); return this },
      or() { return this }, // controller also checks both relationship directions
      order() { return this },
      limit(n) { limit = n; return this },
      then(resolve, reject) {
        if (!tables[table]) return reject(new Error('Unexpected table ' + table))
        const data = tables[table].filter(row => filters.every(f => f(row))).slice(0, limit)
          .map(row => Object.fromEntries(fields.map(k => [k, row[k]])))
        calls.push({ table, rows: data.length, fields })
        resolve({ data, error: null })
      },
    }
  }
  supabase.rpc = async name => {
    assert.equal(name, 'shadow_echo_v2_source_counts_v1')
    calls.push({ table: name })
    return { data: [], error: null }
  }
  async function feed(viewer = 'reader', limit = 20, handler = getReaderPostsFeed) {
    const res = { status(n) { this.code = n; return this }, json(body) { return body } }
    const result = await handler({ user: { user_id: viewer }, query: { limit } }, res)
    assert.equal(res.code, 200, result.message)
    assert.equal(result.ok, true)
    assert.equal(result.total, result.posts.length)
    return result.posts
  }
  return { cache, tables, feed, calls, mine: viewer => feed(viewer, 20, getMyReaderPosts), reads: table => calls.filter(c => c.table === table) }
}

const time = '2026-01-01T00:00:00.000Z'
const user = id => ({ id, is_active: true, name: id, username: id, reader_posts_private: false })
const post = (n, user_id) => ({
  id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'), user_id, visibility: 'public',
  created_at: time, publish_at: time, deleted_at: null, content: 'post ' + n,
})

test('cold load shares one profile and privacy lookup, warm load reuses posts only', async t => {
  const { feed, reads, calls, cache } = await fixture(t)
  const posts = await feed()
  assert.equal(posts.length, 2)
  assert.deepEqual(Object.keys(posts[0].user).sort(), ['avatar_url', 'id', 'is_following', 'name', 'username'])
  t.diagnostic('Cold queries ' + calls.length + ', users ' + reads('users').length)
  assert.equal(reads('users').length, 1)
  assert.equal(reads('users')[0].rows, 1)
  assert.ok(reads('users')[0].fields.includes('reader_posts_private'))
  const candidates = await cache.getReaderPostsFeedCandidates()
  assert.equal('__feed_user' in candidates[0], false)
  assert.deepEqual(await feed(), posts)
  assert.equal(reads('reader_posts').length, 1)
  assert.equal(reads('users').length, 2)
})

test('profile changes, deactivation and missing users apply while candidates are warm', async t => {
  const { feed, tables } = await fixture(t)
  assert.equal((await feed())[0].user.name, 'owner')
  tables.users[0].name = 'changed'
  assert.equal((await feed())[0].user.name, 'changed')
  tables.users[0].is_active = false
  assert.deepEqual(await feed(), [])
  tables.users.length = 0
  assert.deepEqual(await feed(), [])
})

test('simultaneous followers, strangers and owners do not share visibility or interactions', async t => {
  const { tables, feed, reads } = await fixture(t)
  tables.users[0].reader_posts_private = true
  tables.user_follows.push({ follower_user_id: 'friend', following_user_id: 'owner' })
  tables.saved_posts.push({ source_type: 'reader_post', user_id: 'friend', source_id: post(1).id })
  tables.reader_post_reactions.push({ post_id: post(1).id, user_id: 'friend', reaction_type: 'like' })
  const [friend, stranger, owner] = await Promise.all([feed('friend'), feed(), feed('owner')])
  assert.equal(friend.length, 2)
  assert.equal(friend.find(p => p.id === post(1).id).is_saved, true)
  assert.equal(friend.find(p => p.id === post(1).id).my_reaction, 'like')
  assert.equal(friend[0].user.is_following, true)
  assert.deepEqual(stranger, [])
  assert.ok(owner.length === 2 && owner.every(p => p.is_owner && !p.is_saved && !p.my_reaction))
  assert.equal(reads('reader_posts').length, 1)
  tables.chat_blocks.push({ blocker_user_id: 'friend', blocked_user_id: 'owner' })
  assert.deepEqual(await feed('friend'), [])
})

test('a private switch and an invalidation do not expose stale posts', async t => {
  const { feed, tables, cache, reads } = await fixture(t)
  assert.equal((await feed()).length, 2)
  tables.users[0].reader_posts_private = true
  assert.deepEqual(await feed(), [])
  tables.users[0].reader_posts_private = false
  tables.reader_posts[0].deleted_at = time
  cache.invalidateReaderPostsFeedCandidateCache()
  assert.deepEqual((await feed()).map(p => p.id), [post(2).id])
  assert.equal(reads('reader_posts').length, 2)
})

test('Echo and standard posts share the same owner lookup and preserve source visibility', async t => {
  const { feed, tables, reads } = await fixture(t)
  tables.social_echoes.push({ id: 'echo', source_type: 'reader_post', source_id: post(1).id,
    reader_post_id: post(2).id, user_id: 'owner', destination: 'feed', audience: 'public', created_at: time })
  const posts = await feed()
  assert.equal(posts.length, 2)
  assert.equal(posts.find(p => p.is_echo).source_reader_post.user.name, 'owner')
  assert.equal(reads('users').length, 1)
  tables.users[0].reader_posts_private = true
  assert.deepEqual(await feed(), [])
})

test('empty feed and bounded reads for a large candidate pool', async t => {
  const { feed, tables, cache, reads } = await fixture(t)
  tables.reader_posts = []
  assert.deepEqual(await feed(), [])
  assert.equal(reads('users').length, 0)
  cache.invalidateReaderPostsFeedCandidateCache()
  tables.users = Array.from({ length: 130 }, (_, i) => user('u' + i))
  tables.reader_posts = tables.users.map((u, i) => post(i, u.id))
  assert.equal((await feed('reader', 999)).length, 30)
  assert.equal(reads('users')[0].rows, 120)
  assert.equal((await feed('reader', 0)).length, 1)
})

test('a disabled owner disappears on the next controller read without flushing candidates', async t => {
  const { feed, tables, reads } = await fixture(t)
  assert.equal((await feed()).length, 2)
  tables.users[0].is_active = false
  assert.deepEqual(await feed(), [])
  assert.equal(reads('reader_posts').length, 1)
})

test('candidate TTL and owner-only visibility stay independent', async t => {
  const { feed, tables, reads } = await fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  tables.reader_posts[0].visibility = 'only_me'
  assert.deepEqual((await feed()).map(p => p.id), [post(2).id])
  now += 299999
  assert.equal((await feed('owner')).length, 2)
  assert.equal(reads('reader_posts').length, 1)
  now += 1
  assert.equal((await feed()).length, 1)
  assert.equal(reads('reader_posts').length, 2)
})

test('profile reads outside the shared feed still fetch their own counts and posts', async t => {
  const { mine, reads, tables } = await fixture(t)
  tables.reader_posts[0].visibility = 'private'
  assert.equal((await mine('owner')).length, 2)
  assert.deepEqual(await mine('reader'), [])
  assert.ok(reads('social_echoes').some(c => c.fields.includes('share_count') && !c.fields.includes('echo_text')))
})

test('ranking uses shared counts while newer posts keep priority', async t => {
  const { feed, tables, reads } = await fixture(t)
  tables.reader_posts.push(post(3, 'owner'))
  tables.reader_posts[0].publish_at = '2026-01-02T00:00:00.000Z'
  tables.social_echoes.push({ user_id: 'other', source_type: 'reader_post', source_id: post(3).id,
    destination: 'shadow', share_count: 9 })
  const ids = (await feed()).map(p => p.id)
  assert.deepEqual(ids, [post(1).id, post(3).id, post(2).id])
  assert.equal(reads('social_echoes').filter(c => c.fields.includes('share_count') && !c.fields.includes('echo_text')).length, 1)
})

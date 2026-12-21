import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isPublicChatStoryHomeRequest, CHAT_STORY_HOME_SELECT, publicChatStoryHomeItem } from '../src/services/publicChatStoryHomeShape.service.js'
import { isPublicMangaFeedRequest, MANGA_FEED_STORY_SELECT, MANGA_FEED_AUTHOR_SELECT, publicMangaFeedItem } from '../src/services/publicMangaFeedShape.service.js'

const query = { view: 'chat_story_home', story_type: 'chat_story', sort: 'updated', limit: '40', language: 'Khmer' }
const sample = {
  id: 's1', title: 'Story', cover_url: 'https://example.test/cover.webp',
  main_genre: 'Romance', story_type: 'chat_story', story_status: 'Completed',
  total_views: 123, total_comments: 7, tags: ['Idol'], description: 'Original complete description',
  total_episodes: 18, updated_at: '2026-12-02T00:00:00Z', created_at: '2026-12-01T00:00:00Z',
  author_id: 'a1', user_id: 'u1', is_adult: false, status: 'published', deleted_at: null,
  is_shadow_exclusive: false, story_language: 'Khmer', access_type: 'paid',
}
const author = { id: 'a1', page_name: 'Author', bio: 'Long profile' }

test('strict opt-in cannot alter unrelated public story routes or filters', () => {
  assert.equal(isPublicChatStoryHomeRequest(query), true)
  assert.equal(isPublicChatStoryHomeRequest({ ...query, language: 'English' }), true)
  const { language, ...withoutLanguage } = query
  assert.equal(isPublicChatStoryHomeRequest(withoutLanguage), true)
  for (const patch of [
    { view: undefined }, { view: 'manga_feed' }, { story_type: 'manga' },
    { sort: 'latest' }, { limit: '41' }, { limit: 40 },
    { search: 'Story' }, { genre: 'Romance' }, { story_status: 'Completed' },
    { ranking: '1' }, { genre_pagination: '1' }, { new_arrivals_pagination: '1' },
    { language: ['Khmer', 'English'] }, { max_episodes: '20' },
  ]) assert.equal(isPublicChatStoryHomeRequest({ ...query, ...patch }), false, JSON.stringify(patch))
  assert.equal(isPublicChatStoryHomeRequest(null), false)
})

test('card contract retains full description, tags, episode count, views and dates', () => {
  const item = publicChatStoryHomeItem(sample)
  const fields = CHAT_STORY_HOME_SELECT.split(', ')
  assert.deepEqual(Object.keys(item).sort(), [...fields].sort())
  for (const field of fields) assert.deepEqual(item[field], sample[field], field)
  assert.deepEqual(publicChatStoryHomeItem({ ...sample, tags: null }).tags, [])
  assert.equal(publicChatStoryHomeItem({ ...sample, story_status: '' }).story_status, 'New')
  for (const field of ['author_id', 'author_page', 'user_id', 'access_type', 'has_wait_free_episode']) {
    assert.ok(!(field in item))
  }
})

const source = readFileSync(new URL('../src/controllers/publicStories.controller.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getPublicStories(req, res)')
const end = source.indexOf('export async function getPublicStoryRecommendations(', start)
assert.ok(start >= 0 && end > start)
const controllerBody = source.slice(start, end).replace('export async function', 'async function')
const fullSelect = source.match(/const PUBLIC_STORY_LIST_SELECT = \[([\s\S]*?)\]\.join\(', '\)/)[1]
const legacySelect = [...fullSelect.matchAll(/'([^']+)'/g)].map(match => match[1]).join(', ')

// Invoke the real controller with a recording DB double. Does not contact a
// production database or claim to independently verify the age policy service.
async function invoke(input, options = {}) {
  const { adult = false, storyError = false } = options
  const rows = options.rows || [
    sample,
    { ...sample, id: 's2', updated_at: '2026-12-03T00:00:00Z', is_adult: true },
    { ...sample, id: 's3', updated_at: '2026-12-04T00:00:00Z', story_language: 'English' },
    { ...sample, id: 's4', updated_at: '2026-12-05T00:00:00Z', status: 'draft' },
    { ...sample, id: 's5', updated_at: '2026-12-06T00:00:00Z', is_shadow_exclusive: true },
    { ...sample, id: 's6', updated_at: '2026-12-07T00:00:00Z', deleted_at: '2026-12-10T00:00:00Z' },
    { ...sample, id: 's7', updated_at: '2026-12-08T00:00:00Z', story_type: 'manga' },
    { ...sample, id: 's8', updated_at: '2026-12-09T00:00:00Z', is_adult: false },
  ]
  const calls = [], filters = []
  let ageCalls = 0, summaryCalls = 0
  const supabase = {
    from(table) {
      let fields, limit = Infinity, order = null
      const predicates = []
      return {
        select(value) { fields = value; calls.push([table, value]); return this },
        eq(key, value) {
          filters.push(['eq', key, value]); predicates.push(row => row[key] === value); return this
        },
        is(key, value) { filters.push(['is', key, value]); predicates.push(row => row[key] == value); return this },
        or(value) {
          filters.push(['or', value])
          if (value === 'is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false') {
            predicates.push(row => row.is_shadow_exclusive == null || row.is_shadow_exclusive === false)
          }
          return this
        },
        in(key, values) { predicates.push(row => values.includes(row[key])); return this },
        order(key, opts) { order = key; filters.push(['order', key, opts]); return this },
        limit(value) { limit = value; filters.push(['limit', value]); return this },
        then(resolve) {
          const data = (table === 'author_pages' ? [author] : rows)
            .filter(row => predicates.every(fn => fn(row)))
            .sort((a,b) => order ? Date.parse(b[order]) - Date.parse(a[order]) : 0)
            .slice(0, limit)
            .map(row => Object.fromEntries(fields.split(',').map(k => k.trim()).map(k => [k,row[k]])))
          return Promise.resolve({ data, error: table !== 'author_pages' && storyError ? new Error('story read failed') : null }).then(resolve)
        },
      }
    },
  }
  const dependencies = {
    supabase, CHAT_STORY_HOME_SELECT, isPublicChatStoryHomeRequest, publicChatStoryHomeItem,
    isPublicMangaFeedRequest, MANGA_FEED_STORY_SELECT, MANGA_FEED_AUTHOR_SELECT, publicMangaFeedItem,
    PUBLIC_STORY_LIST_SELECT: legacySelect, NEW_ARRIVALS_STORY_LIST_SELECT: 'id,title',
    resolveRelationshipGroup: () => '', normalizeSearch: () => '', isDiscoverMoreSort: () => false,
    normalizeLimit: (v, fallback, cap) => Math.min(Number(v || fallback), cap),
    getReaderAgeAccess: async () => { ageCalls++; return { can_view_adult_stories: adult } },
    applyAdultStoryVisibility: (q, age) => age.can_view_adult_stories ? q : q.eq('is_adult', false),
    applyStorySort: (q, sort) => { assert.equal(sort, 'updated'); return q.order('updated_at', { ascending: false }) },
    getStoryAccessSummaries: async ids => { summaryCalls++; return new Map(ids.map(id => [id, {}])) },
    publicStoryListItem: row => row,
    searchConfidenceFields: () => ({}), searchSubmitCandidateFields: () => ({}),
    console: { error() {} },
  }
  const getPublicStories = Function(...Object.keys(dependencies), controllerBody + '\nreturn getPublicStories;')(...Object.values(dependencies))
  let status, body
  await getPublicStories({ query: input }, { status(code) { status = code; return this }, json(data) { body = data; return this } })
  return { status, body, calls, filters, ageCalls, summaryCalls }
}

test('one projected story query only; author and summary queries skipped', async () => {
  const r = await invoke(query)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.ageCalls, 1)
  assert.equal(r.summaryCalls, 0)
  assert.deepEqual(r.calls, [['shadow_reader_visible_stories_v1', CHAT_STORY_HOME_SELECT]])
  assert.deepEqual(r.body.stories.map(s => s.id), ['s8', 's1'])
  assert.deepEqual(r.body.stories[1], publicChatStoryHomeItem(sample))
  for (const [key,value] of [['story_type','chat_story'],['story_language','Khmer'],['status','published'],['is_adult',false]]) {
    assert.ok(r.filters.some(f => f[0] === 'eq' && f[1] === key && f[2] === value))
  }
  assert.ok(r.filters.some(f => f[0] === 'is' && f[1] === 'deleted_at' && f[2] === null))
  assert.ok(r.filters.some(f => f[0] === 'or' && f[1].includes('is_shadow_exclusive')))
  assert.ok(r.filters.some(f => f[0] === 'limit' && f[1] === 40))
})

test('legacy response and author/summary queries stay intact; same card values and order', async () => {
  const { view, ...legacy } = query
  const a = await invoke(legacy)
  const b = await invoke(query)
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.equal(a.summaryCalls, 1)
  assert.deepEqual(a.calls.map(c => c[0]), ['shadow_reader_visible_stories_v1', 'author_pages'])
  assert.equal(a.calls[0][1], legacySelect)
  assert.equal(a.body.stories[0].author_page.bio, author.bio)
  assert.deepEqual(a.body.stories.map(publicChatStoryHomeItem), b.body.stories)
})

test('adult access and language remain scoped; 40 most recently updated retained', async () => {
  const adult = await invoke(query, { adult: true })
  assert.equal(adult.status, 200)
  assert.deepEqual(adult.body.stories.map(s => s.id), ['s8','s2','s1'])
  const rows = Array.from({ length: 50 }, (_,i) => ({
    ...sample, id: String(i), updated_at: new Date(Date.UTC(2026,11,1,0,i)).toISOString(),
  }))
  const r = await invoke(query, { rows })
  assert.equal(r.status, 200)
  assert.equal(r.body.stories.length, 40)
  assert.equal(r.body.stories[0].id, '49')
  assert.equal(r.body.stories.at(-1).id, '10')
})

test('DB failure remains a 500 and never becomes an empty success', async () => {
  const r = await invoke(query, { storyError: true })
  assert.equal(r.status, 500)
  assert.equal(r.body.ok, false)
  assert.equal(r.body.error, 'story read failed')
})

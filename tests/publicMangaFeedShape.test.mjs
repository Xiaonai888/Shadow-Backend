import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isPublicMangaFeedRequest, MANGA_FEED_STORY_SELECT, MANGA_FEED_AUTHOR_SELECT, publicMangaFeedItem } from '../src/services/publicMangaFeedShape.service.js'

import { isPublicChatStoryHomeRequest } from '../src/services/publicChatStoryHomeShape.service.js'

const feedQuery = { view: 'manga_feed', sort: 'latest', story_type: 'manga', limit: '100', language: 'Khmer' }
const story = {
  id: 's1', author_id: 'a1', title: 'Manga title', cover_url: 'https://example.test/cover.webp',
  main_genre: 'Romance', story_type: 'manga', story_status: 'Completed', is_adult: false,
  total_views: 125, total_likes: 12, created_at: '2026-12-01T00:00:00.000Z',
  description: 'Long description', tags: ['romance'], total_episodes: 20, status: 'published',
  updated_at: '2026-12-05T00:00:00.000Z', story_language: 'Khmer', user_id: 'user1',
}
const page = { id: 'a1', page_name: 'Author', page_username: 'author', bio: 'Long profile', user_id: 'user1' }

test('only the exact Manga feed opt-in takes the compact path', () => {
  assert.equal(isPublicMangaFeedRequest(feedQuery), true)
  assert.equal(isPublicMangaFeedRequest({ ...feedQuery, language: 'English' }), true)
  assert.equal(isPublicMangaFeedRequest({ view: 'manga_feed' }), false)
  for (const patch of [
    { view: 'home_card' }, { sort: 'popular' }, { story_type: 'novel' }, { limit: '99' },
    { genre: 'Romance' }, { search: 'title' }, { ranking: '1' }, { genre_pagination: '1' },
    { new_arrivals_pagination: '1' }, { language: ['Khmer', 'English'] }, { limit: 100 },
    { view: undefined },
  ]) assert.equal(isPublicMangaFeedRequest({ ...feedQuery, ...patch }), false, JSON.stringify(patch))
  assert.equal(isPublicMangaFeedRequest(null), false)
})

test('every Manga UI field retained; unused story and author detail omitted', () => {
  const item = publicMangaFeedItem(story, page)
  for (const field of ['id', 'title', 'cover_url', 'main_genre', 'story_type', 'story_status', 'is_adult', 'total_views', 'total_likes', 'created_at']) {
    assert.equal(item[field], story[field], field)
  }
  assert.deepEqual(item.author_page, { page_name: 'Author', page_username: 'author' })
  assert.equal(publicMangaFeedItem(story, null).author_page, null)
  assert.equal(publicMangaFeedItem({ ...story, story_status: null }, page).story_status, 'New')
  assert.equal(publicMangaFeedItem({ ...story, is_adult: true }, page).is_adult, true)
  for (const field of ['description', 'tags', 'user_id', 'author_id', 'has_wait_free_episode']) assert.ok(!(field in item))
  assert.ok(!('bio' in item.author_page))
})

const source = readFileSync(new URL('../src/controllers/publicStories.controller.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getPublicStories(req, res)')
const end = source.indexOf('export async function getPublicStoryRecommendations(', start)
assert.ok(start >= 0 && end > start)
const controllerBody = source.slice(start, end).replace('export async function', 'async function')
const fullSelect = source.match(/const PUBLIC_STORY_LIST_SELECT = \[([\s\S]*?)\]\.join\(', '\)/)[1]
const legacySelect = [...fullSelect.matchAll(/'([^']+)'/g)].map(match => match[1]).join(', ')

// Execute the real list controller in an isolated fixture with a recording
// Supabase double. This checks query branching and response, not a live database.
async function invoke(query, { adult = false, authorError = false } = {}) {
  const calls = []
  const filters = []
  const stories = [
    story,
    { ...story, id: 's2', author_id: 'missing', is_adult: true, created_at: '2026-12-02T00:00:00.000Z' },
  ]
  const supabase = {
    from(table) {
      const rows = table === 'author_pages' ? [page] : stories
      let fields, restricted = false, maximum = Infinity, selectedIds = null
      const builder = {
        select(value) { fields = value; calls.push([table, value]); return this },
        eq(...args) { filters.push(['eq', ...args]); if (args[0] === 'is_adult' && args[1] === false) restricted = true; return this },
        is(...args) { filters.push(['is', ...args]); return this },
        or(...args) { filters.push(['or', ...args]); return this },
        in(column, values) { assert.equal(column, 'id'); selectedIds = values; return this },
        order(...args) { filters.push(['order', ...args]); return this },
        limit(value) { maximum = value; filters.push(['limit', value]); return this },
        then(resolve) {
          const filtered = rows.filter(row => (!restricted || !row.is_adult) && (!selectedIds || selectedIds.includes(row.id))).slice(0, maximum)
          const data = filtered.map(row => Object.fromEntries(fields.split(',').map(key => key.trim()).map(key => [key, row[key]])))
          return Promise.resolve({ data, error: table === 'author_pages' && authorError ? new Error('author lookup failed') : null }).then(resolve)
        },
      }
      return builder
    },
  }
  let accessCalls = 0
  let ageCalls = 0
  const dependencies = {
    supabase, isPublicMangaFeedRequest, MANGA_FEED_STORY_SELECT, MANGA_FEED_AUTHOR_SELECT, publicMangaFeedItem,
    isPublicChatStoryHomeRequest,
    PUBLIC_STORY_LIST_SELECT: legacySelect,
    NEW_ARRIVALS_STORY_LIST_SELECT: "id,title",
    resolveRelationshipGroup: () => '', normalizeSearch: () => '', isDiscoverMoreSort: () => false,
    normalizeLimit: (val, fallback, cap) => Math.min(Number(val || fallback), cap),
    getReaderAgeAccess: async () => { ageCalls++; return { can_view_adult_stories: adult } },
    applyAdultStoryVisibility: (q, age) => age.can_view_adult_stories ? q : q.eq('is_adult', false),
    applyStorySort: (q, sort) => { assert.equal(sort, 'latest'); return q.order('created_at', { ascending: false }) },
    getStoryAccessSummaries: async ids => { accessCalls++; return new Map(ids.map(id => [id, {}])) },
    publicStoryListItem: row => row,
    searchConfidenceFields: () => ({}), searchSubmitCandidateFields: () => ({}),
    console: { error() {} },
  }
  const getPublicStories = Function(...Object.keys(dependencies), controllerBody + '\nreturn getPublicStories;')(...Object.values(dependencies))
  let status, body
  const res = { status(code) { status = code; return this }, json(data) { body = data; return this } }
  await getPublicStories({ query }, res)
  return { status, body, calls, filters, accessCalls, ageCalls }
}

test('compact controller skips the access summary and reads only required fields', async () => {
  const result = await invoke(feedQuery)
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.ageCalls, 1)
  assert.equal(result.accessCalls, 0)
  assert.deepEqual(result.calls, [
    ['shadow_reader_visible_stories_v1', MANGA_FEED_STORY_SELECT],
    ['author_pages', MANGA_FEED_AUTHOR_SELECT],
  ])
  assert.equal(result.body.stories.length, 1)
  assert.deepEqual(result.body.stories[0], publicMangaFeedItem(story, page))
  assert.ok(result.filters.some(row => row[0] === 'eq' && row[1] === 'is_adult' && row[2] === false))
  assert.ok(result.filters.some(row => row[0] === 'eq' && row[1] === 'story_language' && row[2] === 'Khmer'))
  assert.ok(result.filters.some(row => row[0] === 'eq' && row[1] === 'story_type' && row[2] === 'manga'))
  assert.ok(result.filters.some(row => row[0] === 'eq' && row[1] === 'status' && row[2] === 'published'))
  assert.ok(result.filters.some(row => row[0] === 'is' && row[1] === 'deleted_at' && row[2] === null))
  assert.ok(result.filters.some(row => row[0] === 'or' && row[1].includes('is_shadow_exclusive')))
  assert.ok(result.filters.some(row => row[0] === 'limit' && row[1] === 100))
})

test('legacy GET still fetches the existing full fields and access summaries', async () => {
  const { view, ...legacy } = feedQuery
  const result = await invoke(legacy)
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.accessCalls, 1)
  assert.equal(result.calls[0][1], legacySelect)
  assert.equal(result.body.stories[0].description, story.description)
  assert.equal(result.body.stories[0].author_page.bio, page.bio)
})

test('adult scope and stable created_at ordering retained; missing author safe', async () => {
  const result = await invoke(feedQuery, { adult: true })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.deepEqual(result.body.stories.map(row => row.id), ['s2', 's1'])
  assert.equal(result.body.stories[0].author_page, null)
  assert.equal(result.body.stories[0].is_adult, true)
})

test('author lookup failure remains an error, not an empty or partial success', async () => {
  const result = await invoke(feedQuery, { authorError: true })
  assert.equal(result.status, 500)
  assert.equal(result.body.ok, false)
})

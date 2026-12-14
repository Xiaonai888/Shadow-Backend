import test from 'node:test'
import assert from 'node:assert/strict'
import { buildStoryTitleCandidateFilter, hasStrongStoryTitle, mergeStorySearchCandidates, prioritizeStoryTitleMatches, STORY_SEARCH_CANDIDATE_LIMIT } from '../src/services/storySearchCandidates.service.js'
const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const typo = 'កម្មសិទ្ធិអាលដូស៍'
const story = { id: 'correct', title, total_views: 1 }
const other = { id: 'other', title: 'Unrelated story', total_views: 99999 }
test('exact and Khmer typo titles are strong without AI', () => {
  for (const query of [title, typo, 'កម្មសិទ្ធិ អាល់ដូស៍']) assert.equal(hasStrongStoryTitle(query, [story]), true)
  assert.equal(hasStrongStoryTitle(typo, [other]), false)
})
test('candidate fragments can retrieve title despite missing Khmer mark', () => {
  const terms = buildStoryTitleCandidateFilter(typo).split(',').map(s => s.slice('title.ilike.*'.length, -1))
  assert.ok(terms.some(term => title.includes(term)))
  assert.ok(terms.length <= 12)
})
test('long titles are not blocked by the old 32-character limit', () => {
  const result = buildStoryTitleCandidateFilter('a long title with many words and extra characters')
  assert.ok(result.length > 0 && result.split(',').length <= 12)
})
test('short and punctuation-only queries do not request fallback', () => {
  for (const q of ['a', 'ab', '%,()_*', 'ក']) assert.equal(buildStoryTitleCandidateFilter(q), '')
})
test('filter terms never interpolate PostgREST operators', () => {
  const result = buildStoryTitleCandidateFilter('abc),title.eq.xyz%_def')
  assert.ok(result.split(',').every(s => /^title\.ilike\.\*[\p{L}\p{M}\p{N}]+\*$/u.test(s)))
})
test('merge preserves primary rows and rejects unrelated fallback', () => {
  assert.deepEqual(mergeStorySearchCandidates(typo, [other], [story, story, {id:'noise',title:'random'}]), [other, story])
})
test('same id cannot replace an already visible primary row', () => {
  assert.deepEqual(mergeStorySearchCandidates(typo, [story], [{...story,total_views:999}]), [story])
})
test('strong title wins over popularity; metadata-only candidates survive', () => {
  assert.deepEqual(prioritizeStoryTitleMatches(typo, [other, story]), [story, other])
})
test('existing order remains when no relevant title match', () => {
  const rows = [other, {id:'z',title:'Something different'}]
  assert.deepEqual(prioritizeStoryTitleMatches(typo, rows), rows)
})
test('candidate request limit remains bounded', () => assert.equal(STORY_SEARCH_CANDIDATE_LIMIT, 80))

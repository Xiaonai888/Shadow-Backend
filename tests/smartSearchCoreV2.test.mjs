import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSmartSearch, getSmartSearchVariants, makeSmartSearchOrFilter,
  scoreSmartSearchResult, rankSmartSearchResults, rankSmartSearchEntries,
  suggestSmartSearchCorrection,
} from '../src/services/smartSearchCore.service.js'
import { scoreSmartSearchSimilarity } from '../src/services/smartSearchSimilarity.service.js'

const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const score = (q, t = title) => scoreSmartSearchResult(q, [t])

test('exact Khmer title retains old score', () => assert.equal(score(title), 1000))
test('missing Khmer sign is a strong full-title match', () => {
  assert.ok(score('កម្មសិទ្ធិអាលដូស៍') >= 900)
  assert.equal(suggestSmartSearchCorrection('កម្មសិទ្ធិអាលដូស៍', [title]), title)
})
test('whitespace and zero width characters', () => {
  assert.equal(score('កម្មសិទ្ធិ អាល់ដូស៍'), 980)
  assert.equal(score('កម្មសិទ្ធិ\u200Bអាល់ដូស៍'), 1000)
})
test('partial title and partial typo', () => {
  assert.equal(score('អាល់ដូស៍'), 650)
  assert.ok(score('អាលដូស') >= 600)
  assert.ok(score('កម្មសិទ្ធិអាល់ដូស') >= 800)
})
test('one vowel typo and one transposition', () => {
  assert.ok(score('កម្មសិទ្ធិអាល់ដុស៍') >= 850)
  assert.ok(score('shdaow', 'shadow') >= 800)
})
test('long title beyond previous 32 codepoint fallback', () => {
  const long = title.repeat(3)
  assert.ok(score(long.replace('អាល់','អាល'), long) >= 900)
})
test('other languages and normalization', () => {
  for (const v of ['Shadow Novel', '魔法故事', '物語の世界', '그림자 이야기']) assert.equal(score(v, v), 1000)
  assert.equal(score('shadow novel', 'Shadow Novel'), 1000)
  assert.equal(score('Ｓｈａｄｏｗ', 'shadow'), 1000)
  assert.equal(normalizeSmartSearch(' A\u200B  B '), 'a b')
})
test('unrelated and too short fuzzy queries do not become strong matches', () => {
  assert.equal(score('សាលារៀន'), 0)
  assert.equal(scoreSmartSearchSimilarity('a', 'shadow').score, 0)
  assert.equal(score('', title), 0)
  assert.equal(score('banana', 'shadow'), 0)
})
test('exact ranks above typo and popularity', () => {
  const exact = { id: 'exact', title, total_views: 1 }
  const wrong = { id: 'wrong', title: 'កម្មសិទ្ធិអាលដូស៍', total_views: 999999 }
  const other = { id: 'other', title: 'សាលារៀន', total_views: 999999 }
  const result = rankSmartSearchResults([wrong, other, exact], title, {fields:['title'],minimumScore:180})
  assert.deepEqual(result.map(x=>x.id), ['exact','wrong'])
  assert.equal(result[0], exact)
  assert.equal(Object.hasOwn(exact,'score'), false)
  const scored = rankSmartSearchEntries([wrong, exact], title, {fields:['title']})
  assert.equal(scored[0].score, 1000)
  assert.ok(scored[1].score >= 900)
})
test('legacy aliases and SQL filter remain compatible and bounded', () => {
  assert.ok(getSmartSearchVariants('ស្នេហា').includes('romance'))
  assert.equal(score('novel', 'ប្រលោមលោក'), 650)
  assert.equal(makeSmartSearchOrFilter(['title','invalid.column'], 'hello'), 'title.ilike.*hello*')
  assert.ok(makeSmartSearchOrFilter(['title'],'hello,or(status.eq.private)').split(',').every(s=>s.startsWith('title.ilike.*')))
  assert.ok(getSmartSearchVariants('ស្នេហា', 2).length <= 2)
})
test('ambiguous full-title correction is withheld', () => {
  assert.equal(suggestSmartSearchCorrection('កម្មសិទ្ធិអាលដូស៍', [title,'កម្មសិទ្ធិអាលដូស']), '')
})
test('public rank keeps limits and returns raw items', () => {
  const a={id:'a',title:'shadow'}, b={id:'b',title:'shadow novel'}
  assert.deepEqual(rankSmartSearchResults([b,a],'shadow',{limit:1}),[a])
  assert.deepEqual(rankSmartSearchResults([a],'shadow',{limit:0}),[])
  assert.deepEqual(rankSmartSearchResults(null,'shadow'),[])
})

test('do not suggest another title when an exact or space-equivalent candidate exists', () => {
  const typo = 'កម្មសិទ្ធិអាលដូស៍'
  assert.equal(suggestSmartSearchCorrection(title, [title, typo]), '')
  assert.equal(suggestSmartSearchCorrection('កម្មសិទ្ធិ អាល់ដូស៍', [title, typo]), '')
})

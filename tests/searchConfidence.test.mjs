import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateSearchConfidence as evaluate } from '../src/services/searchConfidence.service.js'
import { scoreStoryTitle } from '../src/services/storySearchCandidates.service.js'
const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const typo = 'កម្មសិទ្ធិអាលដូស៍'
const row = (id,title,fields={}) => ({id,title,...fields})
const target = row('1',title)

test('exact title and Khmer missing mark score high without AI', () => {
  for (const q of [title,typo,'កម្មសិទ្ធិ អាល់ដូស៍']) {
    const result=evaluate(q,[target]); assert.equal(result.level,'high');assert.equal(result.eligibleForAi,false)
    assert.equal(result.topScore,scoreStoryTitle(q,title))
  }
})
test('strong title wins over unrelated popular result',()=>{
  const r=evaluate(typo,[row('2','An unrelated story',{total_views:100000}),target]);assert.equal(r.level,'high');assert.ok(r.gap>=80)
})
test('two matching titles are ambiguous, not an AI request',()=>{
  const r=evaluate(title,[target,row('2',title)]);assert.equal(r.reason,'ambiguous_matches');assert.equal(r.gap,0);assert.equal(r.eligibleForAi,false)
})
test('duplicate ID does not create fake ambiguity',()=>{
  const r=evaluate(title,[target,target]);assert.equal(r.level,'high');assert.equal(r.candidateCount,1)
})
test('valid partial title is usable even below strong threshold',()=>{
  const r=evaluate('អាល់ដូស៍',[target]);assert.equal(r.level,'medium');assert.equal(r.eligibleForAi,false)
})
test('matching genre or author metadata prevents AI',()=>{
  for (const [q,extra] of [['romance',{main_genre:'Romance'}],['Shadow Author',{author_name:'Shadow Author'}],['time travel',{tags:['time travel']}]]) {
    const r=evaluate(q,[row('2','Unrelated title',extra)]);assert.equal(r.reason,'usable_metadata');assert.equal(r.eligibleForAi,false)
  }
})
test('weak and empty matches permit consideration, not execution',()=>{
  assert.equal(evaluate('unmatched query',[]).reason,'no_results');assert.equal(evaluate('unmatched query',[]).eligibleForAi,true)
  const r=evaluate('unmatched query',[target]);assert.equal(r.reason,'weak_matches');assert.equal(r.eligibleForAi,true)
})
test('empty, punctuation and short queries cannot activate AI',()=>{
  for(const q of ['', '  ', '!!!', 'a', 'rom', '魔法']) assert.equal(evaluate(q,[]).eligibleForAi,false)
})
test('invalid, oversized or truncated input cannot be treated as an AI miss',()=>{
  for(const [q,items] of [['unmatched',null],['a'.repeat(121),[]],['unmatched',[{}]],['unmatched',Array.from({length:241},(_,i)=>row(i+1,'Unrelated'))]]) assert.equal(evaluate(q,items).eligibleForAi,false)
})
test('conflicting duplicate candidate titles fail closed on weak result',()=>{
  const r=evaluate('unmatched query',[row('1','One'),row('1','Two')]);assert.equal(r.reason,'incomplete_candidates')
})
test('exact matching works in the five reader languages',()=>{
  for (const q of [title,'The Last Rose','魔法世界','物語の終わり','사랑의 기억']) assert.equal(evaluate(q,[row('1',q)]).level,'high')
})

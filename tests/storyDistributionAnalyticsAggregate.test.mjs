import test from 'node:test'
import assert from 'node:assert/strict'
import { createDistributionAnalyticsAggregator } from '../src/services/storyDistributionAnalyticsAggregate.service.js'

test('threshold, unique actors and partial flag', () => {
  const a = createDistributionAnalyticsAggregator()
  a.add(Array.from({length:500}, (_, i) => ({section_key:'you_might_like', story_id:'a', actor_key:`user:${i}`, action:'view'})))
  a.add([{section_key:'you_might_like', story_id:'a', actor_key:'user:0', action:'read'}])
  a.add(Array.from({length:499}, (_, i) => ({section_key:'ranking', story_id:'b', actor_key:`user:${i}`, action:'view'})))
  const r = a.summarize({date:'2026-12-23',partial:true})
  assert.equal(r.topStories.length,1)
  assert.equal(r.topStories[0].qualifiedViews,500)
  assert.equal(r.topStories[0].qualifiedReads,1)
  assert.equal(r.meta.totalUniqueUsers,500)
  assert.equal(r.meta.partial,true)
})

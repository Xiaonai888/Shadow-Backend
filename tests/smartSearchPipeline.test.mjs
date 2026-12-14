import test from 'node:test'
import assert from 'node:assert/strict'
import { buildStoryTitleCandidateFilter, hasStrongStoryTitle, mergeStorySearchCandidates, prioritizeStoryTitleMatches } from '../src/services/storySearchCandidates.service.js'
import { searchConfidenceFields, discoverSearchConfidenceFields } from '../src/services/searchConfidenceReport.service.js'
import { createGenreTitleIdResolver, genreTitleIdFilter } from '../src/services/genreSearchTitleIds.service.js'
import { createSearchVerifiedLearning } from '../src/services/searchVerifiedLearning.service.js'
import { searchSubmitCandidateFields, withDiscoverSearchSubmitCandidate } from '../src/services/searchSubmitCandidate.service.js'

const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const typo = 'កម្មសិទ្ធិអាលដូស៍'
const phrase = `រកចំណងជើង ${title}`
const target = {id:'4c80648d-092e-40d3-84cf-c1ab125d6b28',title}
const noise = {id:'4c80648d-092e-40d3-84cf-c1ab125d6b29',title:'Unrelated popular story',total_views:1000000}
const payload = stories => ({ok:true,type:'all',results:stories,sections:{stories,other_language_stories:[],readers:[],pages:[],pdfs:[],posts:[]}})

test('normal candidate miss -> bounded typo lookup -> rank -> confidence -> no local hint', () => {
  assert.equal(hasStrongStoryTitle(typo,[noise]),false)
  const filter=buildStoryTitleCandidateFilter(typo)
  assert.ok(filter.split(',').some(term=>title.includes(term.slice('title.ilike.*'.length,-1))))
  const rows=prioritizeStoryTitleMatches(typo,mergeStorySearchCandidates(typo,[noise],[target]))
  assert.equal(rows[0].id,target.id)
  const report=searchConfidenceFields(typo,rows).search_confidence
  assert.equal(report.level,'high');assert.equal(report.eligible_for_ai,false)
  assert.deepEqual(searchSubmitCandidateFields(typo,rows,{enabled:true,submitted:true,firstPage:true}),{})
})

test('genre resolver shares ranking but scopes candidate IDs and never authorizes them', async () => {
  let loads=0
  const resolve=createGenreTitleIdResolver()
  const loadRows=async()=>{loads++;return [noise,target]}
  const a=await resolve({keyword:typo,scope:['genre','Khmer',false],loadRows})
  assert.deepEqual(a,[target.id]);assert.equal(genreTitleIdFilter(a),`id.in.(${target.id})`)
  await resolve({keyword:typo,scope:['genre','Khmer',false],loadRows})
  await resolve({keyword:typo,scope:['genre','Khmer',true],loadRows})
  assert.equal(loads,2)
})

test('verified Discover correction becomes a shared title hint, but cannot replace live scoped results', () => {
  const learning=createSearchVerifiedLearning()
  const original=payload([])
  const options={enabled:true,submitted:true,learning}
  const proposed=withDiscoverSearchSubmitCandidate(original,phrase,options)
  assert.equal(proposed.search_correction_candidate,title)
  assert.equal(learning.lookup(phrase),null)
  assert.equal(original.search_correction_candidate,undefined)
  const corrected=payload([target])
  withDiscoverSearchSubmitCandidate(corrected,title,{enabled:true,learnFrom:phrase,learning})
  assert.equal(learning.lookup(phrase),title)
  assert.deepEqual(searchSubmitCandidateFields(phrase,[],{...options,firstPage:true}),{search_correction_candidate:title})
  assert.deepEqual(searchSubmitCandidateFields(phrase,[target],{...options,firstPage:true}),{})
  assert.deepEqual(searchSubmitCandidateFields(phrase,[],{...options,firstPage:false}),{})
})

test('other-language results prevent a correction and cannot train preferred-language lookup', () => {
  const learning=createSearchVerifiedLearning()
  const original=payload([])
  original.sections.other_language_stories=[target]
  original.results=[target]
  assert.equal(withDiscoverSearchSubmitCandidate(original,phrase,{enabled:true,submitted:true,learning}),original)
  withDiscoverSearchSubmitCandidate(original,title,{enabled:true,learnFrom:phrase,learning})
  assert.equal(learning.lookup(phrase),null)
  assert.equal(discoverSearchConfidenceFields(phrase,'all',original.sections).search_confidence.eligible_for_ai,false)
})

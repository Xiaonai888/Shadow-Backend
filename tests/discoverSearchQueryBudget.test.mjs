import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildBoundedDiscoverIlikeFilter as build,boundDiscoverTagTerms as tags,DISCOVER_OR_QUERY_BUDGET as cap,DISCOVER_TAG_QUERY_BUDGET as tagCap} from '../src/services/discoverSearchQueryBudget.service.js'
import {getSmartSearchVariants} from '../src/services/smartSearchCore.service.js'
import {scoreStoryTitle,buildStoryTitleCandidateFilter} from '../src/services/storySearchCandidates.service.js'
const columns=['title','description','story_type','story_language','main_genre','story_status','access_type']
const phrase='រកចំណងជើង កម្មសិទ្ធិអាល់ដូស៍'
const length=filter=>new URLSearchParams({or:`(${filter})`}).toString().length
// Use the actual controller's pure term-generation functions, with no DB or
// network dependencies. This reproduces the production query construction.
const source=readFileSync(new URL('../src/controllers/discoverSearch.controller.js',import.meta.url),'utf8')
const groups=source.slice(source.indexOf('const SEARCH_SYNONYM_GROUPS ='),source.indexOf('function cleanKeyword'))
const functions=source.slice(source.indexOf('function cleanKeyword'),source.indexOf('function uniqueById'))
const getTerms=new Function('getSmartSearchVariants','buildBoundedDiscoverIlikeFilter',`const MAX_SEARCH_TERMS=28,MAX_SCAN_LIMIT=80;${groups}\n${functions}\nreturn getSearchTerms`)(getSmartSearchVariants,build)
test('production long Khmer query exceeds old filter budget; new filter retains exact clause across columns',()=>{
 const terms=getTerms(phrase);const old=terms.flatMap(t=>columns.map(c=>`${c}.ilike.*${t}*`)).join(',');const next=build(columns,terms)
 assert.ok(length(old)>cap);assert.ok(length(next)<=cap);for(const c of columns)assert.ok(next.split(',').includes(`${c}.ilike.*${phrase}*`));assert.ok(next.length>0);assert.ok(next.length<old.length)
 console.log('encoded OR bytes: old',length(old),'new',length(next))
})
test('short search retains all clauses and original ordering',()=>{
 const terms=['Rose','ros'];assert.equal(build(columns,terms),terms.flatMap(t=>columns.map(c=>`${c}.ilike.*${t}*`)).join(','))
})
test('maximum-length Khmer query remains bounded and preserves whole title',()=>{
 const q='កំពូល'.repeat(24);const terms=[q,...getTerms(q)];const next=build(columns,terms);assert.ok(length(next)<=cap);assert.ok(next.startsWith(`title.ilike.*${q}*`))
})
test('tag arrays obey their own encoded budget',()=>{
 const terms=getTerms(phrase);const t=tags(terms);assert.equal(t[0],terms[0]);assert.ok(new URLSearchParams({tags:`ov.{${t.join(',')}}`}).toString().length<=tagCap)
})
test('invalid inputs are rejected, no malformed filter or empty terms',()=>{
 assert.equal(build(['title','invalid,field'],['Rose','Rose','a,b','a(b)','']), 'title.ilike.*Rose*');assert.equal(build(columns,[]),'');assert.deepEqual(tags(['Rose','Rose','a,b']),['Rose'])
})
test('new guest typo still scores strongly and matches bounded title fragments',()=>{
 const title='កំពូលអ្នកកប់សព',typo='កំពូលអ្នកកបសព';assert.ok(scoreStoryTitle(typo,title)>=800);assert.ok(buildStoryTitleCandidateFilter(typo).split(',').some(term=>title.includes(term.slice('title.ilike.*'.length,-1))))
})

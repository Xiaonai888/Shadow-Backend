import test from 'node:test'
import assert from 'node:assert/strict'
import { searchConfidenceFields as report, discoverSearchConfidenceFields as discover } from '../src/services/searchConfidenceReport.service.js'
const title='កម្មសិទ្ធិអាល់ដូស៍', q='កម្មសិទ្ធិអាលដូស៍', row={id:'1',title}
test('normal browsing does not compute or expose confidence',()=>assert.deepEqual(report('',null),{}))
test('typo is a high confidence visible story match',()=>{const r=report(q,[row]).search_confidence; assert.equal(r.level,'high');assert.equal(r.coverage,'visible_page');assert.equal(r.eligible_for_ai,false)})
test('empty pages do not authorize AI',()=>{const r=report(q,[]).search_confidence;assert.equal(r.level,'unknown');assert.equal(r.observed_level,'low');assert.equal(r.eligible_for_ai,false)})
test('genre page stays scoped and does not claim full coverage',()=>assert.equal(report(q,[row],{scope:'genre'}).search_confidence.scope,'genre'))
test('discover only evaluates current-language stories, not unrelated post results',()=>{const r=discover(q,'all',{stories:[],posts:[{id:'2'}],other_language_stories:[row]}).search_confidence;assert.equal(r.reason,'other_results_present');assert.equal(r.eligible_for_ai,false)})
test('non-story tabs do not change response',()=>assert.deepEqual(discover(q,'pdfs',{}),{}))

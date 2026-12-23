import test from 'node:test'
import assert from 'node:assert/strict'
import {previewCohorts} from '../src/services/storyDistributionCohortPreview.service.js'
const row={audience:'v1:0',unique_impressions:1000,unique_qualified_reads:100,complete:false}
test('incomplete data remains report only',()=>{const [r]=previewCohorts([row],[row]);assert.equal(r.outcome,null);assert.equal(r.mode,'report_only')})
test('cohort limit',()=>assert.throws(()=>previewCohorts(Array(9).fill(row),[])))

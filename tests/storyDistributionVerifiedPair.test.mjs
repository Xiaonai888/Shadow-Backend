import test from 'node:test'
import assert from 'node:assert/strict'
import { selectVerifiedPair } from '../src/services/storyDistributionVerifiedPair.service.js'
const sample={audience:'v1:0',unique_impressions:100,unique_clicks:50,unique_qualified_reads:40,complete:true}
const baseline={...sample,unique_impressions:500,complete:true}
const args={day:'2026-12-22',storyId:'12345678-1234-1234-1234-123456789abc',samples:[sample],baselines:[baseline]}
test('matches verified cohort',()=>assert.equal(selectVerifiedPair(args).samples.length,1))
test('rejects incomplete sample',()=>assert.equal(selectVerifiedPair({...args,samples:[{...sample,complete:false}]}).samples.length,0))
test('rejects incomplete baseline',()=>assert.equal(selectVerifiedPair({...args,baselines:[{...baseline,complete:false}]}).samples.length,0))
test('rejects impossible funnel',()=>assert.equal(selectVerifiedPair({...args,samples:[{...sample,unique_clicks:101}]}).samples.length,0))
test('rejects oversized input',()=>assert.throws(()=>selectVerifiedPair({...args,samples:Array(9).fill(sample)})))

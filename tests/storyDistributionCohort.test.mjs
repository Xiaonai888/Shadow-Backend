import test from 'node:test'
import assert from 'node:assert/strict'
import { distributionCohort } from '../src/services/storyDistributionCohort.service.js'
const secret = 'test-only-secret-'.repeat(3)
test('stable assignment',()=>assert.equal(distributionCohort('user:123',secret),distributionCohort('user:123',secret)))
test('bounded groups',()=>{const groups=new Set(Array.from({length:1000},(_,i)=>distributionCohort(`user:${i}`,secret)));assert.equal(groups.size,8);for(const group of groups)assert.match(group,/^v1:[0-7]$/)})
test('missing secret fails closed',()=>assert.equal(distributionCohort('user:123',''),null))
test('invalid identity fails closed',()=>assert.equal(distributionCohort('unknown',secret),null))

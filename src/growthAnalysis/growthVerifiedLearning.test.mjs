import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeVerifiedLearning} from './growthVerifiedLearning.js'
import {createGrowthVerifiedLearningReader} from './growthVerifiedLearningRead.js'
const key='daily:decline_active_readers'
const row={problem_key:key,action_kind:'manual_review',outcome:'closed_improved',summary:'Review reading errors',evidence:{after_end:'2026-12-25'}}
test('improvement is not causal proof',()=>assert.equal(summarizeVerifiedLearning([row],key)[0].causal_proof,false))
test('failure remains failure',()=>assert.equal(summarizeVerifiedLearning([{...row,outcome:'closed_no_improvement'}],key)[0].outcome,'closed_no_improvement'))
test('duplicate rejected',()=>assert.throws(()=>summarizeVerifiedLearning([row,row],key)))
test('wrong problem rejected',()=>assert.throws(()=>summarizeVerifiedLearning([row],'daily:decline_registrations')))
test('bounded read and no write',async()=>{const q={select(){return this},eq(k,v){assert.equal(v,key);return this},limit(n){assert.equal(n,5);return this},then(resolve){resolve({data:[row],error:null})}};const read=createGrowthVerifiedLearningReader({db:{from(t){assert.equal(t,'shadow_growth_verified_learning');return q}}});assert.equal((await read(key)).length,1)})

import test from 'node:test'
import assert from 'node:assert/strict'
import {collectGrowthLearning} from './growthLearningContext.js'
const input={period:'daily',end:'2026-12-26',issues:[{id:'decline_active_readers'}]}
test('only bounded aggregate lesson fields leave backend',async()=>{
 const rows=await collectGrowthLearning(input,async key=>{assert.equal(key,'daily:decline_active_readers');return [{kind:'manual_review',outcome:'closed_no_improvement',observed_through:'2026-12-25',summary:'PRIVATE'}]})
 assert.equal(rows[0].lessons[0].outcome,'closed_no_improvement');assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/)
})
test('read failure explicit',async()=>assert.equal((await collectGrowthLearning(input,async()=>{throw Error('secret')}))[0].status,'unavailable'))
test('future evidence excluded',async()=>assert.equal((await collectGrowthLearning(input,async()=>[{kind:'manual_review',outcome:'closed_improved',observed_through:'2026-12-27'}]))[0].lessons.length,0))

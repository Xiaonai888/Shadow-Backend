import {summarizeVerifiedLearning} from './growthVerifiedLearning.js'
import {createGrowthTask,checkedGrowthQuery} from './dailySnapshot.service.js'
export function createGrowthVerifiedLearningReader({db,clock=Date.now}={}){
 if(typeof db?.from!=='function')throw Error('GROWTH_DB_REQUIRED')
 const task=createGrowthTask('verified_learning',clock)
 return async key=>{
 summarizeVerifiedLearning([],key)
 return task(key,async signal=>summarizeVerifiedLearning(await checkedGrowthQuery(db.from('shadow_growth_verified_learning').select('problem_key,action_kind,outcome,summary,evidence').eq('problem_key',key).limit(5),'verified_learning',signal),key))
 }
}

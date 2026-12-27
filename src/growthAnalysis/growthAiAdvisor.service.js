import {collectGrowthLearning} from './growthLearningContext.js';
import {buildGrowthAdvisorInput} from './growthAdvisorInput.js';
import {advise} from './aiAdvisor.js';
import {growthAiPolicy} from './growthAiPolicy.js';
import {createGrowthAiProvider} from './growthAiProvider.js';
import {cambodiaDay} from './growthConfig.js';
// Call only from the claimed daily worker, never from a GET endpoint.
export function createGrowthAiAdvisor({env=process.env,clock=Date.now,fetcher,learningReader}={}){
 const policy=growthAiPolicy(env); const provider=createGrowthAiProvider({policy,apiKey:env.OPENAI_API_KEY,fetcher});
 let attempted=null;
 return async report=>{
 const input=buildGrowthAdvisorInput(report); const fallback=()=>advise(report);
 if(!policy.enabled||input.period!=='daily'||input.coverage!=='observed'||!input.issues.length)return {source:'rules',advice:fallback()};
 const day=cambodiaDay(clock());
 if(attempted===day)return {source:'rules',reason:'daily_budget',advice:fallback()};
 attempted=day;
 try{
 if(learningReader) input.learning=await collectGrowthLearning(input,learningReader);
 return {source:'ai',advice:await provider(input)}}catch{return {source:'rules',reason:'provider_failed',advice:fallback()}};
 };
}

import {execute,uuid,LibraryError} from './database.js';
import {dailyGenerationLimit,usageToken} from './budgetPolicy.js';
import {LANGUAGES,slugPattern} from './model.js';
export function createGenerationBudget({db,env=process.env}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AIC_DATABASE_REQUIRED');
 return Object.freeze({
 async reserve({actor,requestId,language,categoryId,model,maxOutputTokens}){
 if(!LANGUAGES.includes(language)||typeof categoryId!=='string'||!slugPattern.test(categoryId)||typeof model!=='string'||!/^[\w.:-]{1,120}$/.test(model)||!Number.isInteger(maxOutputTokens)||maxOutputTokens<1||maxOutputTokens>1200)throw new LibraryError('AIC_INVALID_BUDGET',400);
 const r=await execute(db.rpc('shadow_aic_budget_reserve_v1',{p_actor:uuid(actor),p_request:uuid(requestId),p_language:language,p_category:categoryId,p_model:model,p_max_output:maxOutputTokens,p_limit:dailyGenerationLimit(env)}));
 if(typeof r?.allowed!=='boolean')throw new LibraryError('AIC_DATABASE_UNAVAILABLE');return r;
 },
 async finish({requestId,outcome,usage}){
 if(!['ok','error'].includes(outcome))throw new LibraryError('AIC_INVALID_OUTCOME',400);
 const r=await execute(db.rpc('shadow_aic_budget_finish_v1',{p_request:uuid(requestId),p_outcome:outcome,p_input:usageToken(usage?.inputTokens),p_output:usageToken(usage?.outputTokens)}));
 if(r?.ok!==true)throw new LibraryError('AIC_BUDGET_FINISH_FAILED');return r;
 }
 });
}

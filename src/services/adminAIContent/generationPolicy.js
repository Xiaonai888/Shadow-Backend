import {LibraryError} from './database.js';
export function generationConfig(env){
 if(env.ADMIN_AI_CONTENT_GENERATION_ENABLED!=='true')throw new LibraryError('AIC_GENERATION_DISABLED');
 const model=env.ADMIN_AI_CONTENT_MODEL, key=env.OPENAI_API_KEY;
 if(typeof model!=='string'||!/^[\w.:-]{1,120}$/.test(model)||typeof key!=='string'||!key.trim())throw new LibraryError('AIC_GENERATION_NOT_CONFIGURED');
 return {model,key,maxOutputTokens:1200};
}
// A durable reservation adapter is mandatory; no process-local budget fallback.
export function requireBudget(budget){if(typeof budget?.reserve!=='function'||typeof budget?.finish!=='function')throw new TypeError('AIC_BUDGET_REQUIRED');return budget;}

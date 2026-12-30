import {LibraryError} from './database.js';
export function dailyGenerationLimit(env=process.env){
 const raw=env.ADMIN_AI_CONTENT_DAILY_GENERATION_LIMIT;
 if(typeof raw!=='string'||!/^\d{1,4}$/.test(raw)||Number(raw)<1||Number(raw)>1000)throw new LibraryError('AIC_BUDGET_NOT_CONFIGURED');
 return Number(raw);
}
export function usageToken(v){return Number.isSafeInteger(v)&&v>=0&&v<=2147483647?v:null;}

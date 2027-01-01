import {createHash} from 'node:crypto';
import {LANGUAGES,slugPattern} from './model.js';
export function generationRequestId(language,category,day){const h=createHash('sha256').update(JSON.stringify(['aic-auto-v1',language,category,day])).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;}
export function createAutoGenerationWorker({loadScopes,hasStock,generate,env=process.env,clock=()=>new Date()}={}){
 if(![loadScopes,hasStock,generate,clock].every(f=>typeof f==='function'))throw new TypeError('AIC_AUTO_GENERATION_DEPENDENCIES');
 const enabled=()=>['ADMIN_AI_CONTENT_ENABLED','ADMIN_AI_CONTENT_GENERATION_ENABLED','ADMIN_AI_CONTENT_AUTO_GENERATION_WORKER_ENABLED'].every(k=>env[k]==='true');
 let busy=false;
 return Object.freeze({async tick(){const result={attempted:0,generated:0,failed:0};const actor=env.ADMIN_AI_CONTENT_SYSTEM_ACTOR_ID;
 if(!enabled()||busy||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actor??''))return {...result,skipped:true};
 busy=true;try{const rows=await loadScopes();if(!Array.isArray(rows)||rows.length>100)throw Error('AIC_SCOPE_LIMIT');
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(clock());
 for(const row of rows){if(!enabled()||result.attempted>=5)break;if(row?.auto_generate_enabled!==true||!LANGUAGES.includes(row.language)||!slugPattern.test(row.category_id??'')||!['AI','MIX'].includes(row.source_mode))continue;
 try{if(await hasStock(row.language,row.category_id))continue;if(!enabled())break;result.attempted++;await generate(actor,{requestId:generationRequestId(row.language,row.category_id,day),language:row.language,categoryId:row.category_id});result.generated++;}catch{result.failed++;}}
 return result;}finally{busy=false;}}});
}

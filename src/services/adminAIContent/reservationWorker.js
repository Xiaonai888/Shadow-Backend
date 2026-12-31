import {dueContentSlots} from './scheduleEngine.js';
import {LANGUAGES,slugPattern} from './model.js';
export function createReservationWorker({loadScopes,claim,resolveDestination,env=process.env,clock=()=>new Date()}={}){
 if(typeof resolveDestination!=='function'||typeof loadScopes!=='function'||typeof claim?.reserve!=='function')throw new TypeError('AIC_WORKER_DEPENDENCIES');
 let busy=false;
 const enabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true'&&env.ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED==='true';
 return Object.freeze({async tick(){
 const result={reserved:0,attempted:0,failed:0};
 if(!enabled()||busy)return {...result,skipped:true};
 busy=true;
 try{
 const rows=await loadScopes();
 if(!Array.isArray(rows)||rows.length>100)throw Error('AIC_SCOPE_LIMIT');
 const now=clock();
 for(const row of rows){
 if(!enabled()||result.attempted>=20)break;
 if(row?.auto_post_enabled!==true||!LANGUAGES.includes(row.language)||!slugPattern.test(row.category_id??''))continue;
 let slots;try{slots=dueContentSlots({schedule:row.schedule,now});}catch{result.failed++;continue;}
 if(!slots.length)continue;
 try{const destination=await resolveDestination(row.language,row.category_id);if(!destination?.id||destination.language!==row.language)throw Error();}catch{result.failed++;continue;}
 for(const slot of slots){if(!enabled()||result.attempted>=20)break;result.attempted++;try{if(await claim.reserve(row.language,row.category_id,slot))result.reserved++;}catch{result.failed++;}}
 }
 return result;
 }finally{busy=false;}
 }});
}

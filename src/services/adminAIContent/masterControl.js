import {execute,LibraryError,requireRow} from './database.js';

// Durable, default-OFF automation control. Never infer ON from a missing table,
// missing singleton row, malformed DB response or temporary database outage.
const fields='id,automation_enabled,revision,updated_at';
export function createMasterControl(db,{clock=()=>new Date()}={}){
 if(typeof db?.from!=='function')throw new TypeError('AIC_MASTER_DATABASE_REQUIRED');
 const table=()=>db.from('shadow_ai_content_master');
 async function read(){
  const row=requireRow(await execute(table().select(fields).eq('id',1).maybeSingle()));
  if(row.id!==1||typeof row.automation_enabled!=='boolean'||!Number.isInteger(row.revision)||row.revision<1)
   throw new LibraryError('AIC_MASTER_INVALID');
  return {enabled:row.automation_enabled,revision:row.revision,updatedAt:row.updated_at};
 }
 async function allow(){try{return (await read()).enabled===true}catch{return false}}
 async function save(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='enabled,expectedRevision'
   ||typeof input.enabled!=='boolean'||!Number.isInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>=2147483647)
   throw new LibraryError('AIC_INVALID_MASTER',400);
  const row=requireRow(await execute(table().update({automation_enabled:input.enabled,revision:input.expectedRevision+1,updated_at:clock().toISOString()})
   .eq('id',1).eq('revision',input.expectedRevision).select(fields).maybeSingle()));
  if(row.id!==1||row.automation_enabled!==input.enabled||row.revision!==input.expectedRevision+1)
   throw new LibraryError('AIC_MASTER_INVALID');
  return {item:{enabled:row.automation_enabled,revision:row.revision,updatedAt:row.updated_at}};
 }
 return Object.freeze({read:async()=>({item:await read()}),allow,save});
}

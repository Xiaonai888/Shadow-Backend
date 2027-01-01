import {execute,uuid,requireRow,LibraryError} from './database.js';
import {validateLibraryInput,validateLibraryQuery} from './validation.js';
import {encodeCursor,decodeCursor} from './libraryCursor.js';
const fields='id,language,category_id,source,title,caption,body,image_key,status,revision,request_id,published_at,created_at,updated_at';
export function createLibraryStore(db,categories){
 if(typeof db?.from!=='function'||typeof categories?.requireActive!=='function')throw new TypeError('AIC_STORE_DEPENDENCIES');
 const table=()=>db.from('shadow_ai_content_library');
 return Object.freeze({
 async list(input){const p=validateLibraryQuery(input);let q=table().select(fields);for(const [k,v] of Object.entries({language:p.language,category_id:p.categoryId,source:p.source,status:p.status}))if(v!==null)q=q.eq(k,v);if(p.cursor){const c=decodeCursor(p.cursor);q=q.or(`created_at.lt.${c.createdAt},and(created_at.eq.${c.createdAt},id.lt.${c.id})`)}const rows=await execute(q.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(p.limit+1));if(!Array.isArray(rows)||rows.length>p.limit+1)throw new LibraryError('AIC_DATABASE_UNAVAILABLE');const items=rows.slice(0,p.limit);return {items,hasMore:rows.length>p.limit,nextCursor:rows.length>p.limit?encodeCursor(items.at(-1)):null}},
 async get(id){return requireRow(await execute(table().select(fields).eq('id',uuid(id)).maybeSingle()))},
 // Trusted internal caller supplies source; public API must derive it server-side.
 async create(input,requestId){const p=validateLibraryInput(input);const request=uuid(requestId);await categories.requireActive(p.categoryId);return requireRow(await execute(table().insert({language:p.language,category_id:p.categoryId,source:p.source,title:p.title,caption:p.caption,body:p.body,status:'DRAFT',request_id:request}).select(fields).single()))}
 });
}

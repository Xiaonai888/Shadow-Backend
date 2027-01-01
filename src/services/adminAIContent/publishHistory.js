import {execute,LibraryError} from './database.js';
import {scope} from './settingsPolicy.js';
export function createPublishHistory(db){return async(language,categoryId,query={})=>{
 const key=scope(language,categoryId);const page=Number(query.page??1);if(!Number.isInteger(page)||page<1||page>1000)throw new LibraryError('AIC_INVALID_PAGE',400);
 const rows=await execute(db.from('shadow_ai_content_post_jobs').select('id,language,category_id,content_id,source,slot_at,status,publish_outcome,provider_id,error_code,updated_at').match(key).order('created_at',{ascending:false}).order('id',{ascending:false}).range((page-1)*20,page*20));
 if(!Array.isArray(rows)||rows.length>21)throw new LibraryError('AIC_HISTORY_INVALID');return {items:rows.slice(0,20),page,hasMore:rows.length>20};
};}

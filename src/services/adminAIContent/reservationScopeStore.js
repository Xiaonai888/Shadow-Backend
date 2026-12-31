import {execute} from './database.js';
export function createReservationScopeLoader(db){
 if(typeof db?.from!=='function')throw new TypeError('AIC_DATABASE_REQUIRED');
 return async()=>execute(db.from('shadow_ai_content_settings').select('language,category_id,schedule,auto_post_enabled').eq('auto_post_enabled',true).order('language').order('category_id').limit(101));
}

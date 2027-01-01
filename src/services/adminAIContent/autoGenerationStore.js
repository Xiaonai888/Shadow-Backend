import {execute} from './database.js';
export function createAutoGenerationStore(db){if(typeof db?.from!=='function')throw new TypeError('AIC_DATABASE_REQUIRED');return Object.freeze({
 loadScopes:()=>execute(db.from('shadow_ai_content_settings').select('language,category_id,source_mode,auto_generate_enabled').eq('auto_generate_enabled',true).order('language').order('category_id').limit(101)),
 async hasStock(language,category){const rows=await execute(db.from('shadow_ai_content_library').select('id').eq('language',language).eq('category_id',category).eq('source','AI').in('status',['DRAFT','READY']).limit(1));if(!Array.isArray(rows))throw Error('AIC_STOCK_UNAVAILABLE');return rows.length>0;}
 });}

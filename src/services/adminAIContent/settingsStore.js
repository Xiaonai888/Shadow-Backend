import {execute,requireRow} from './database.js';
import {scope,settingsInput} from './settingsPolicy.js';
const fields='language,category_id,source_mode,mix_strategy,ai_ratio,allow_fallback,daily_limit,schedule,revision,auto_generate_enabled,auto_post_enabled,updated_at';
export function createSettingsStore(db,categories){
 const table=()=>db.from('shadow_ai_content_settings');
 return Object.freeze({async get(language,categoryId){const key=scope(language,categoryId);await categories.requireActive(categoryId);const item=await execute(table().select(fields).match(key).maybeSingle());return {item:item??{...key,source_mode:'MANUAL',mix_strategy:'ALTERNATE',ai_ratio:1,allow_fallback:false,daily_limit:1,schedule:{mode:'DAILY',timezone:'Asia/Phnom_Penh',times:['07:00']},revision:0,auto_generate_enabled:false,auto_post_enabled:false}}},async save(language,categoryId,input){const key=scope(language,categoryId);const {expectedRevision,patch}=settingsInput(input);await categories.requireActive(categoryId);const values={...patch,revision:expectedRevision+1,updated_at:new Date().toISOString()};const query=expectedRevision===0?table().insert({...key,...values}):table().update(values).match(key).eq('revision',expectedRevision);return {item:requireRow(await execute(query.select(fields).maybeSingle()))}}});
}

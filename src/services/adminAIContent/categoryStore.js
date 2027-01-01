import {execute,requireRow,LibraryError} from './database.js';
import {validateCategory} from './validation.js';
import {slugPattern,INITIAL_CATEGORIES} from './model.js';
const fields='id,label,active,sort_order,created_at,updated_at';
export function createCategoryStore(db){
 const table=()=>db.from('shadow_ai_content_categories');
 return Object.freeze({
 async list(){return execute(table().select(fields).order('sort_order').order('id').limit(101))},
 async create(input){const category=validateCategory(input);return requireRow(await execute(table().insert(category).select(fields).single()))},
 async update(id,input,expectedUpdatedAt){if(!slugPattern.test(id)||!input||typeof input!=='object'||Object.keys(input).some(k=>!['label','active'].includes(k))||typeof expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(expectedUpdatedAt)))throw new LibraryError('AIC_INVALID_CATEGORY',400);
 const patch={updated_at:new Date().toISOString()};if(input.label!==undefined)patch.label=validateCategory({id,label:input.label}).label;if(input.active!==undefined){if(typeof input.active!=='boolean'||(!input.active&&INITIAL_CATEGORIES.some(c=>c.id===id)))throw new LibraryError('AIC_INVALID_CATEGORY',400);patch.active=input.active}if(Object.keys(patch).length===1)throw new LibraryError('AIC_INVALID_CATEGORY',400);
 return requireRow(await execute(table().update(patch).eq('id',id).eq('updated_at',expectedUpdatedAt).select(fields).maybeSingle()))},
 async requireActive(id){const row=await execute(table().select('id').eq('id',id).eq('active',true).maybeSingle());if(!row)throw new LibraryError('AIC_CATEGORY_INACTIVE',409);return row}
 });
}

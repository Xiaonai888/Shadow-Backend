const uuidPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const timestampPattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
export const chatError=(code,message,statusCode=400)=>Object.assign(new Error(message),{code:`SHADOW_AI_CHAT_${code}`,statusCode})
const invalid=()=>chatError('INVALID','Invalid chat request.')
export function object(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw invalid();return value}
export function uuid(value){if(typeof value!=='string'||!uuidPattern.test(value))throw invalid();return value.toLowerCase()}
export function string(value,max){if(typeof value!=='string'||!value.trim()||value.trim().length>max||value.includes('\0'))throw invalid();return value.trim()}
export function adminId(value){return string(value,128)}
export function boolean(value){if(typeof value!=='boolean')throw invalid();return value}
export function settings(value){object(value,['mode','scope','language']);if(!['full_knowledge','local_only','preorder_simulation'].includes(value.mode)||!['general','preorder','discover','support','reader','author','account','diamonds','pdf'].includes(value.scope)||!['km','en','zh','ja','ko'].includes(value.language))throw invalid();return {mode:value.mode,scope:value.scope,language:value.language}}
export function timestamp(value){if(typeof value!=='string'||!timestampPattern.test(value)||!Number.isFinite(Date.parse(value)))throw invalid();return value}
export function sequence(value){if(!Number.isSafeInteger(value)||value<0)throw invalid();return value}
export const encodeCursor=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
export function decodeCursor(value,type){if(value===undefined||value===null)return null;if(typeof value!=='string'||!value||value.length>512||!/^[\w-]+$/.test(value))throw invalid();try{const d=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));if(type==='messages'){object(d,['seq']);return {seq:sequence(d.seq)}}object(d,type==='chats'?['id','at','pinned']:['id','at']);return {id:uuid(d.id),at:timestamp(d.at),...(type==='chats'?{pinned:boolean(d.pinned)}:{})}}catch{throw invalid()}}
export function pageQuery(value,type){object(value,type==='chats'?['limit','cursor','project_id','q','archived']:['limit','cursor']);const limit=type==='messages'?30:10;if(value.limit!==undefined&&value.limit!==String(limit))throw invalid();const result={limit,cursor:decodeCursor(value.cursor,type)};if(type==='chats'){if(value.archived!==undefined&&!['0','1'].includes(value.archived))throw invalid();result.archived=value.archived==='1';result.projectId=value.project_id===undefined?null:uuid(value.project_id);result.search=value.q===undefined?'':string(value.q,120)}return result}
export function newChat(value){object(value,['project_id','settings','client_request_id']);return {project_id:value.project_id==null?null:uuid(value.project_id),settings:settings(value.settings),client_request_id:uuid(value.client_request_id)}}
export function chatPatch(value){object(value,['title','pinned','archived','project_id']);const out={};if(Object.hasOwn(value,'title'))out.title=string(value.title,120);for(const k of ['pinned','archived'])if(Object.hasOwn(value,k))out[k]=boolean(value[k]);if(Object.hasOwn(value,'project_id'))out.project_id=value.project_id===null?null:uuid(value.project_id);if(!Object.keys(out).length)throw invalid();return out}
export function projectName(value){object(value,['name']);return string(value.name,100)}
export function feedback(value){object(value,['value']);if(![null,'up','down'].includes(value.value))throw invalid();return value.value}
export function sendInput(value){object(value,['text','settings','client_request_id']);return {text:string(value.text,2000),settings:settings(value.settings),client_request_id:uuid(value.client_request_id)}}

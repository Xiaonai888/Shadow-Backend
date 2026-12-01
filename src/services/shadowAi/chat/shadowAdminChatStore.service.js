import {adminId,uuid,encodeCursor,chatError,sequence,sendInput} from './shadowAdminChatInput.js'
const tables={projects:'shadow_ai_admin_chat_projects',chats:'shadow_ai_admin_chats',messages:'shadow_ai_admin_chat_messages'}
const chatFields='id,project_id,title,pinned,archived,settings,created_at,updated_at'
const projectFields='id,name,created_at'
const messageFields='id,seq,role,text,kind,source,scope,language,processing_ms,knowledge_version,feedback,created_at'
const notFound=()=>chatError('NOT_FOUND','Chat or project not found.',404)
const conflict=()=>chatError('CONFLICT','Conversation changed. Reload before retrying.',409)
const unavailable=()=>chatError('UNAVAILABLE','Chat storage unavailable.',503)
const result=async query=>{const {data,error}=await query;if(error)throw unavailable();return data}
const required=async query=>{const data=await result(query);if(!data)throw notFound();return data}
const selectFields=(row,fields)=>Object.fromEntries(fields.split(',').map(k=>[k,row[k]]))
const publicChat=row=>selectFields(row,chatFields)
const publicMessage=row=>selectFields(row,messageFields)
function page(rows,limit,cursor){const visible=rows.slice(0,limit);return {rows:visible,next_cursor:rows.length>limit?encodeCursor(cursor(visible.at(-1))):null}}
function before(cursor,field){return `${field}.lt.${cursor.at},and(${field}.eq.${cursor.at},id.lt.${cursor.id})`}
function searchPattern(text){return `%${text.replace(/[\\%_]/g,'\\$&')}%`}
export function createShadowAdminChatStore({db}={}){
  if(typeof db?.from!=='function'||typeof db?.rpc!=='function')throw new TypeError('Chat database required')
  const own=(table,actor)=>db.from(table).select('*').eq('admin_id',adminId(actor))
  const findChat=(actor,id)=>required(own(tables.chats,actor).eq('id',uuid(id)).maybeSingle())
  const checkProject=async(actor,id)=>{if(id!==null&&id!==undefined)await required(own(tables.projects,actor).eq('id',uuid(id)).maybeSingle())}
  return Object.freeze({
    async listChats(actor,{limit,cursor,projectId,archived,search}){
      let q=db.from(tables.chats).select(chatFields).eq('admin_id',adminId(actor)).eq('archived',archived)
      if(projectId)q=q.eq('project_id',uuid(projectId))
      if(search)q=q.ilike('title',searchPattern(search))
      if(cursor){const b=before(cursor,'updated_at');q=q.or(cursor.pinned?`pinned.eq.false,and(pinned.eq.true,or(${b}))`:`and(pinned.eq.false,or(${b}))`)}
      const rows=await result(q.order('pinned',{ascending:false}).order('updated_at',{ascending:false}).order('id',{ascending:false}).limit(limit+1));const p=page(rows,limit,r=>({pinned:r.pinned,at:r.updated_at,id:r.id}));return {chats:p.rows,next_cursor:p.next_cursor}
    },
    async listProjects(actor,{limit,cursor}){
      let q=db.from(tables.projects).select(projectFields).eq('admin_id',adminId(actor));if(cursor)q=q.or(before(cursor,'created_at'));const rows=await result(q.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(limit+1));const p=page(rows,limit,r=>({at:r.created_at,id:r.id}));return {projects:p.rows,next_cursor:p.next_cursor}
    },
    async createProject(actor,name){return {project:await required(db.from(tables.projects).insert({admin_id:adminId(actor),name}).select(projectFields).single())}},
    async updateProject(actor,id,name){return {project:await required(db.from(tables.projects).update({name}).eq('admin_id',adminId(actor)).eq('id',uuid(id)).select(projectFields).maybeSingle())}},
    async createChat(actor,input){
      const owner=adminId(actor);await checkProject(owner,input.project_id)
      const {data,error}=await db.from(tables.chats).upsert({admin_id:owner,...input},{onConflict:'admin_id,client_request_id',ignoreDuplicates:true}).select(chatFields).maybeSingle();if(error)throw unavailable()
      if(data)return {chat:data};const old=await required(own(tables.chats,owner).eq('client_request_id',input.client_request_id).maybeSingle());return {chat:publicChat(old)}
    },
    async updateChat(actor,id,patch){await checkProject(actor,patch.project_id);return {chat:await required(db.from(tables.chats).update(patch).eq('admin_id',adminId(actor)).eq('id',uuid(id)).select(chatFields).maybeSingle())}},
    async deleteChat(actor,id){await required(db.from(tables.chats).delete().eq('admin_id',adminId(actor)).eq('id',uuid(id)).select('id').maybeSingle());return {}},
    async listMessages(actor,id,{limit,cursor}){
      await findChat(actor,id);let q=db.from(tables.messages).select(messageFields).eq('admin_id',adminId(actor)).eq('chat_id',uuid(id));if(cursor)q=q.lt('seq',cursor.seq);const rows=await result(q.order('seq',{ascending:false}).limit(limit+1));const p=page(rows,limit,r=>({seq:sequence(r.seq)}));return {messages:p.rows.reverse(),next_cursor:p.next_cursor}
    },
    async deleteMessage(actor,chatId,messageId){
      const owner=adminId(actor),id=uuid(chatId),target=uuid(messageId)
      const data=await result(db.rpc('shadow_ai_admin_chat_delete_turn_v1',{p_admin_id:owner,p_chat_id:id,p_message_id:target}))
      if(data?.status==='not_found')throw notFound();if(data?.status==='conflict')throw conflict()
      if(data?.status!=='ok'||data.chat?.id!==id||!Array.isArray(data.deleted_ids)||data.deleted_ids.length!==2||new Set(data.deleted_ids).size!==2||!data.deleted_ids.includes(target))throw unavailable()
      return {chat:publicChat(data.chat),deleted_ids:data.deleted_ids}
    },
    async feedback(actor,chatId,messageId,value){await required(db.from(tables.messages).update({feedback:value}).eq('admin_id',adminId(actor)).eq('chat_id',uuid(chatId)).eq('id',uuid(messageId)).eq('role','assistant').select('id').maybeSingle());return {}},
    async context(actor,id,requestId){
      const chat=await findChat(actor,id);const base=()=>db.from(tables.messages).select(messageFields+',client_request_id').eq('admin_id',adminId(actor)).eq('chat_id',uuid(id));const existing=await result(base().eq('client_request_id',uuid(requestId)).order('seq',{ascending:true}).limit(3));if(existing.length)return {chat:publicChat(chat),existing:existing.map(publicMessage),messages:[],lastSeq:null};if(chat.archived)throw chatError('ARCHIVED','Restore the chat before sending.',409);const rows=await result(base().order('seq',{ascending:false}).limit(20));return {chat:publicChat(chat),existing:[],lastSeq:rows.length?sequence(rows[0].seq):0,messages:rows.reverse().map(publicMessage)}
    },
    async append(actor,id,input,lastSeq,answer){
      const valid=sendInput(input);const data=await result(db.rpc('shadow_ai_admin_chat_append_v1',{p_admin_id:adminId(actor),p_chat_id:uuid(id),p_request_id:valid.client_request_id,p_expected_seq:sequence(lastSeq),p_text:valid.text,p_settings:valid.settings,p_answer:answer}));if(data?.status==='not_found')throw notFound();if(data?.status==='conflict')throw conflict();if(data?.status==='archived')throw chatError('ARCHIVED','Restore the chat before sending.',409);if(data?.status!=='ok'||!Array.isArray(data.messages)||data.messages.length!==2)throw unavailable();return {chat:publicChat(data.chat),messages:data.messages.map(publicMessage),test_only:true}
    }
  })
}

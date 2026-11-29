import {AUTHOR_AUTO_POST_PLATFORMS} from './authorAutoPostSettings.service.js'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status})
const invalid=()=>fail('AUTHOR_AUTO_POST_ADMIN_INVALID')
const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw invalid();return v.toLowerCase()}
const page=v=>{const n=typeof v==='string'&&/^\d+$/.test(v)?Number(v):v;if(!Number.isInteger(n)||n<1||n>100000)throw invalid();return n}
const statuses=['all','queued','publishing','published','partial','failed','cancelled','needs_review']
const actions=['suspend','resume','disconnect','pause_platform','resume_platform','adjust_credit']
const platformActions=['disconnect','pause_platform','resume_platform']
export function createAuthorAutoPostAdminService({db}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_ADMIN_DEPENDENCIES')
 async function call(name,args){
  const {data,error}=await db.rpc(name,args)
  if(error||!data||typeof data.state!=='string')throw fail('AUTHOR_AUTO_POST_ADMIN_DATABASE_ERROR',503)
  if(data.state==='ok')return data
  const codes={invalid:400,not_found:404,conflict:409,insufficient_credit:409}
  throw fail('AUTHOR_AUTO_POST_ADMIN_'+(Object.hasOwn(codes,data.state)?data.state.toUpperCase():'DATABASE_ERROR'),Object.hasOwn(codes,data.state)?codes[data.state]:503)
 }
 async function paged(name,args){const data=await call(name,args);if(!Array.isArray(data.items)||data.items.length>10||data.page!==args.p_page||data.page_size!==10||!Number.isSafeInteger(data.total)||data.total<0)throw fail('AUTHOR_AUTO_POST_ADMIN_RESPONSE_INVALID',503);return data}
 return {
  list({search='',platform=null,status='all',page:pageNumber=1,summary=false}={}){
   if(typeof search!=='string'||Array.from(search.trim()).length>128||(platform!==null&&!AUTHOR_AUTO_POST_PLATFORMS.includes(platform))||!['all','running','paused','suspended','attention'].includes(status)||typeof summary!=='boolean')throw invalid()
   return paged('author_auto_post_admin_list_v1',{p_search:search.trim(),p_platform:platform,p_status:status,p_page:page(pageNumber),p_summary:summary})
  },
  detail(authorId){return call('author_auto_post_admin_detail_v1',{p_author:id(authorId)})},
  history({authorId=null,kind='posts',page:pageNumber=1,status='all'}={}){
   if(!['posts','credits','actions'].includes(kind)||!statuses.includes(status)||(kind!=='posts'&&status!=='all'))throw invalid()
   return paged('author_auto_post_admin_history_v1',{p_author:authorId===null?null:id(authorId),p_kind:kind,p_page:page(pageNumber),p_status:status})
  },
  action(adminId,authorId,{requestId,action,reason,connectionId=null,until=null,delta=null}={}){
   if(typeof adminId!=='string'||!adminId.trim()||adminId.length>128)throw fail('AUTHOR_AUTO_POST_ADMIN_UNAUTHORIZED',401)
   if(!actions.includes(action)||typeof reason!=='string'||!reason.trim()||Array.from(reason.trim()).length>500||reason.includes('\0')||platformActions.includes(action)!==(connectionId!==null)||(until!==null&&(action!=='suspend'||typeof until!=='string'||!Number.isFinite(Date.parse(until))))||(action==='adjust_credit')!==(delta!==null)||(delta!==null&&(!Number.isInteger(delta)||delta===0||Math.abs(delta)>1000000)))throw invalid()
   return call('author_auto_post_admin_action_v1',{p_admin:adminId,p_author:id(authorId),p_request:id(requestId),p_action:action,p_reason:reason.trim(),p_connection:connectionId===null?null:id(connectionId),p_until:until===null?null:new Date(until).toISOString(),p_delta:delta})
  }
 }
}

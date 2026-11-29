import {autoPostError,autoPostChoice} from './authorAutoPostRpc.service.js'
import {createAuthorAutoPostAdminService} from './authorAutoPostAdmin.service.js'
import {createAuthorAutoPostAdminReadV2} from './authorAutoPostAdminReadV2.service.js'
export function createAuthorAutoPostAdminApi({db}={}){
 const admin=createAuthorAutoPostAdminService({db})
 const read=createAuthorAutoPostAdminReadV2({db})
 function actor(context){
  if(typeof context?.adminId!=='string'||!context.adminId.trim()||context.adminId.length>128)throw autoPostError('ADMIN_UNAUTHORIZED',401)
  if(context.hasAllPermissions!==true)throw autoPostError('ADMIN_PERMISSION_REQUIRED',403)
  return context.adminId
 }
 function bool(v){if(v===undefined)return false;return autoPostChoice(v,[true,false,'true','false'])===true||v==='true'}
 return {
  list(context,query={}){actor(context);return admin.list({search:query.search,platform:query.platform===''?null:query.platform,status:query.status,page:query.page,summary:bool(query.summary)})},
  detail(context,authorId){actor(context);return read.detail(authorId)},
  history(context,query={}){actor(context);return admin.history({authorId:query.authorId===''?null:query.authorId,kind:query.kind,page:query.page,status:query.status})},
  purchases(context,query={}){actor(context);return read.purchases({authorId:query.authorId===''?null:query.authorId,product:query.product,page:query.page})},
  action(context,authorId,body={}){return admin.action(actor(context),authorId,body)}
 }
}

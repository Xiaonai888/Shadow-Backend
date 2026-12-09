import { coverError, coverId, coverUploadSpec, COVER_UPLOAD_SECONDS, COVER_MAX_BYTES } from './coverPolicy.js'
const codes={CR_LOGIN_REQUIRED:401,CR_AUTHOR_REQUIRED:403,CR_ACCOUNT_CONFLICT:409,CR_COVER_INVALID:400,CR_COVER_SIZE:413,CR_COVER_STAGE_FULL:429,CR_COVER_EXPIRED:409,CR_COVER_IN_PROGRESS:409,CR_COVER_NOT_FOUND:404,CR_REQUEST_CONFLICT:409}
// Dependency injection keeps this layer testable and inactive until a route is mounted.
// rpc must be the trusted service-role Supabase rpc adapter; never pass a browser client.
export function createCoverUploadService({rpc,storage,enabled}){
  function active(user){if(!enabled())throw coverError('CR_COVER_DISABLED',503);if(typeof user!=='string'||!user.trim()||user.length>128)throw coverError('CR_LOGIN_REQUIRED',401)}
  async function call(user,action,id,bytes=null){
    let r;try{r=await rpc('cr_cover_upload_v1',{p_user_id:user,p_action:action,p_id:id,p_bytes:bytes})}catch{throw coverError('CR_COVER_UNCONFIRMED',503)}
    if(r?.error){const code=r.error.message;throw Object.hasOwn(codes,code)?coverError(code,codes[code]):coverError('CR_COVER_UNCONFIRMED',503)}
    const row=r?.data
    if(row?.ok!==true||row.id!==id||!Number.isSafeInteger(row.bytes)||row.bytes<30||row.bytes>COVER_MAX_BYTES||!['reserved','copying','ready'].includes(row.state))throw coverError('CR_COVER_UNCONFIRMED',503)
    return row
  }
  async function ready(row){return {ok:true,cover_id:row.id,state:'ready',media:await storage.signReadyCover(row.id)}}
  async function init(user,body){
    active(user);const {id,bytes}=coverUploadSpec(body),row=await call(user,'reserve',id,bytes)
    if(row.state==='ready')return ready(row)
    if(row.state!=='reserved'||row.bytes!==bytes)throw coverError('CR_COVER_IN_PROGRESS',409)
    return {ok:true,cover_id:id,state:'reserved',upload_url:await storage.signCoverUpload(id,bytes),expires_in_seconds:COVER_UPLOAD_SECONDS,required_headers:{'Content-Type':'image/webp','Cache-Control':'private, no-store'}}
  }
  async function finalize(user,body){
    active(user);const id=coverId(body?.cover_id)
    // SQL serializes claims across instances. No retry can overwrite the verified final object.
    const row=await call(user,'claim',id)
    if(row.state==='ready')return ready(row)
    if(row.state!=='copying')throw coverError('CR_COVER_UNCONFIRMED',503)
    await storage.copyVerifiedCover(id,row.bytes)
    let complete
    try{complete=await call(user,'complete',id)}catch(e){
      // Ambiguous completion: check state, never remove a possibly committed final object.
      const current=await call(user,'get',id);if(current.state!=='ready')throw e;complete=current
    }
    if(complete.state!=='ready')throw coverError('CR_COVER_UNCONFIRMED',503)
    await storage.removeCoverTemp(id).catch(()=>{})
    return ready(complete)
  }
  async function get(user,id){active(user);const row=await call(user,'get',coverId(id));return row.state==='ready'?ready(row):{ok:true,cover_id:row.id,state:row.state}}
  return {init,finalize,get}
}

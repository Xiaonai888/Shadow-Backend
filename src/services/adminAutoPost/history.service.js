import { AutoPostError,requireUUID,requireDestinationId } from './validation.service.js'
const actions=new Set(['create','reschedule','cancel','retry','claim','published','failed','unknown'])
const fail=(code='AAP_INVALID',status=400)=>{throw new AutoPostError(code,status)}
const unavailable=()=>fail('AAP_DATABASE_UNAVAILABLE',503)
const fields='id,post_id,destination_id,actor_id,action,error_code,created_at'
export function validateAutoPostHistory(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['postId','destinationId','action','page','limit'].includes(k)))fail()
 function number(v,def,max){if(v===undefined)return def;if(!['number','string'].includes(typeof v)||!/^\d{1,4}$/.test(String(v))||Number(v)<1||Number(v)>max)fail();return Number(v)}
 const action=input.action===undefined?'all':input.action
 if(action!=='all'&&!actions.has(action))fail()
 return {postId:input.postId===undefined?null:requireUUID(input.postId),destinationId:input.destinationId===undefined?null:requireDestinationId(input.destinationId),action,page:number(input.page,1,1000),limit:number(input.limit,30,30)}
}
// Read-only. Attach to the existing owner/admin permission + rate-limited router in the integration batch.
export function createAdminAutoPostHistory(db){
 if(typeof db?.from!=='function')throw new TypeError('AAP_HISTORY_DATABASE_REQUIRED')
 return Object.freeze({async list(input){
  const p=validateAutoPostHistory(input),offset=(p.page-1)*p.limit
  let r
  try{
   let q=db.from('shadow_admin_auto_post_history').select(fields)
   if(p.postId)q=q.eq('post_id',p.postId)
   if(p.destinationId)q=q.eq('destination_id',p.destinationId)
   if(p.action!=='all')q=q.eq('action',p.action)
   r=await q.order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+p.limit)
  }catch{unavailable()}
  if(r?.error||!Array.isArray(r?.data)||r.data.length>p.limit+1)unavailable()
  const items=r.data.slice(0,p.limit).map(row=>{
   try{
    requireUUID(row.id);requireUUID(row.post_id)
    if(row.destination_id!==null)requireDestinationId(row.destination_id)
    if(row.actor_id!==null)requireUUID(row.actor_id)
    if(!actions.has(row.action)||typeof row.created_at!=='string'||!Number.isFinite(Date.parse(row.created_at))||(row.error_code!==null&&(typeof row.error_code!=='string'||!/^[A-Z0-9_]{1,100}$/.test(row.error_code))))throw Error()
    if(p.postId&&row.post_id!==p.postId||p.destinationId&&row.destination_id!==p.destinationId||p.action!=='all'&&row.action!==p.action)throw Error()
    return {id:row.id,postId:row.post_id,destinationId:row.destination_id,actorId:row.actor_id,action:row.action,errorCode:row.error_code,createdAt:row.created_at}
   }catch{unavailable()}
  })
  return {items,page:p.page,limit:p.limit,hasMore:r.data.length>p.limit}
 }})
}

import { createHash } from 'node:crypto'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[a-zA-Z0-9:_-]{1,160}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
export class AutoPostError extends Error {
  constructor(code,status=400){super(code);this.code=code;this.status=status}
}
const fail=(code='AAP_INVALID',status=400)=>{throw new AutoPostError(code,status)}
export const requireUUID=v=>{if(typeof v!=='string'||!UUID.test(v))fail();return v.toLowerCase()}
export const requireDestinationId=v=>{if(typeof v!=='string'||!ID.test(v))fail();return v}
export const requireRevision=v=>{if(!Number.isSafeInteger(v)||v<1||v>2147483647)fail();return v}
export function requireInstant(v){if(typeof v!=='string'||!ISO.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail('AAP_INVALID_TIME');return v}
function int(v,def,max){if(v===undefined)return def;if(!['string','number'].includes(typeof v)||!/^\d{1,4}$/.test(String(v))||Number(v)<1||Number(v)>max)fail();return Number(v)}
function choice(v,allowed,def){if(v===undefined)return def;if(!allowed.includes(v))fail();return v}
function keys(v,allowed){if(!obj(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail()}
function ids(v){if(!Array.isArray(v)||v.length>100)fail();const list=v.map(requireDestinationId);if(new Set(list).size!==list.length)fail();return list}
export function validateList(input={}){
  keys(input,['language','platform','status','query','page','limit','day'])
  const {query='',day=null}=input
  if(typeof query!=='string'||query.length>100||query.includes('\0'))fail()
  if(day!==null&&(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day))fail('AAP_INVALID_TIME')
  return {language:choice(input.language,['all','km','en'],'all'),platform:choice(input.platform,['all','facebook','telegram'],'all'),status:choice(input.status,['all','scheduled','published','draft','failed','cancelled'],'all'),query:query.trim(),page:int(input.page,1,1000),limit:int(input.limit,30,30),day}
}
// For trusted service-to-service use only. Media must first be verified by the
// dedicated upload finalizer; destination snapshots must be resolved server-side.
// Never pass untrusted request-body media or destination objects directly here.
export function validateCreate(input,{media=[],targets=[],publicOrigin}={}){
  keys(input,['requestId','content','language','destinationIds','mode','scheduledAt'])
  const {content,language,mode,scheduledAt}=input
  const requestId=requireUUID(input.requestId),destinationIds=ids(input.destinationIds)
  if(typeof content!=='string'||content.length>10000||content.includes('\0')||!['km','en'].includes(language)||!['draft','now','schedule'].includes(mode))fail()
  if(/[\u0E00-\u0E7F]/u.test(content))fail('AAP_LANGUAGE_BLOCKED')
  if(mode==='schedule')requireInstant(scheduledAt);else if(scheduledAt!==null)fail('AAP_INVALID_TIME')
  if(!Array.isArray(media)||media.length>5||(!content.trim()&&!media.length))fail('AAP_INVALID_MEDIA')
  if(media.length){let origin;try{origin=new URL(publicOrigin);if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')throw Error()}catch{fail('AAP_MEDIA_UNAVAILABLE',503)}
    const seen=new Set();media=media.map(m=>{if(!obj(m)||typeof m.key!=='string'||m.key.length>1024||!/^admin-auto-post\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp)$/.test(m.key)||seen.has(m.key)||typeof m.url!=='string'||m.url.length>2048)fail('AAP_INVALID_MEDIA');let url;try{url=new URL(m.url)}catch{fail('AAP_INVALID_MEDIA')}if(url.origin!==origin.origin||url.username||url.password||url.search||url.hash||url.pathname!==`/${m.key}`)fail('AAP_INVALID_MEDIA');seen.add(m.key);return {key:m.key,url:url.href}})
  }
  if(!Array.isArray(targets)||targets.length!==destinationIds.length||new Set(targets.map(x=>x?.id)).size!==targets.length||(!destinationIds.length&&mode!=='draft'))fail('AAP_DESTINATION_NOT_READY')
  const map=new Map(targets.map(t=>[t?.id,t]));targets=destinationIds.map(id=>{const t=map.get(id);if(!obj(t)||t.language!==language||typeof t.name!=='string'||!t.name.trim()||t.name.length>300||!((t.platform==='facebook'&&t.type==='page')||(t.platform==='telegram'&&['channel','group'].includes(t.type)))||(mode!=='draft'&&t.ready!==true))fail('AAP_DESTINATION_NOT_READY');return {id,name:t.name,language,platform:t.platform,type:t.type,ready:t.ready===true}})
  const hash=createHash('sha256').update(JSON.stringify([content,language,[...destinationIds].sort(),mode,scheduledAt,media.map(m=>m.key)])).digest('hex')
  return {requestId,content,language,mode,scheduledAt,media,targets,hash}
}
export function validateAction(action,input){
  if(!['reschedule','cancel','retry'].includes(action))fail()
  keys(input,['id','revision',...(action==='reschedule'?['scheduledAt']:action==='retry'?['destinationIds']:[])])
  const result={id:requireUUID(input.id),revision:requireRevision(input.revision),action,scheduledAt:null,destinationIds:null}
  if(action==='reschedule')result.scheduledAt=requireInstant(input.scheduledAt)
  if(action==='retry'){result.destinationIds=ids(input.destinationIds);if(!result.destinationIds.length)fail()}
  return result
}

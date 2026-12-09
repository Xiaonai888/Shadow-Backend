// Read-only, actor-scoped projection of Batch 01 diagnostic storage.
const ATTEMPTS='social_connection_diagnostic_attempts'
const EVENTS='social_connection_diagnostic_events'
const ATTEMPT_FIELDS='id,platform,operation,status,created_at,updated_at,finished_at'
const EVENT_FIELDS='id,stage,status,source,duration_ms,error_code,http_status,provider_error_code,provider_error_subcode,provider_trace_id,created_at'
const PLATFORMS=new Set(['facebook','instagram','threads','tiktok','telegram'])
const OPERATIONS=new Set(['connect','reconnect','verify','disconnect'])
const STATUSES=new Set(['processing','waiting','review','success','partial','failed','timeout','cancelled'])
const EVENT_STATES=new Set(['pending','processing','waiting','success','partial','failed','timeout','cancelled','skipped'])
const SOURCES=new Set(['browser','admin','backend','database','provider'])
const STAGES=new Set(['connect_click','admin_authentication','admin_permission','environment_check','token_vault_check','provider_configuration','create_oauth_session','generate_authorization_url','open_login_window','receive_callback','validate_oauth_state','exchange_token','extend_token','verify_permissions','fetch_accounts','fetch_pages','encrypt_token','stage_connections','review_confirm','save_connections','refresh_admin','verify_bot','verify_destination','refresh_token','disconnect_connection','cancel_session'])
const PAGE_SIZE=20,MAX_PAGE=1000,MAX_EVENTS=STAGES.size*EVENT_STATES.size
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const date=v=>typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v))
const actorValid=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v)
const validInt=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max
const safeCode=(v,re)=>typeof v==='string'&&re.test(v)?v:null
const optionalInt=(v,min,max)=>validInt(v,min,max)?v:null
export class SocialDiagnosticsReadError extends Error{
  constructor(code,status=400){super(code);this.code=code;this.status=status}
}
const fail=(code,status)=>{throw new SocialDiagnosticsReadError(code,status)}
const unavailable=()=>fail('SOCIAL_DIAGNOSTICS_READ_UNAVAILABLE',503)
function actor(value){if(!actorValid(value))fail('SOCIAL_DIAGNOSTICS_IDENTITY_INVALID',401);return value}
function attempt(row){
  if(!uuid(row?.id)||!PLATFORMS.has(row.platform)||!OPERATIONS.has(row.operation)||!STATUSES.has(row.status)||!date(row.created_at)||!date(row.updated_at)||(row.finished_at!==null&&!date(row.finished_at)))unavailable()
  return {id:row.id,platform:row.platform,operation:row.operation,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,finishedAt:row.finished_at}
}
function event(row){
  if(!uuid(row?.id)||!STAGES.has(row.stage)||!EVENT_STATES.has(row.status)||!SOURCES.has(row.source)||!date(row.created_at))unavailable()
  const provider=row.source==='provider'
  return {id:row.id,stage:row.stage,status:row.status,source:row.source,createdAt:row.created_at,
    durationMs:optionalInt(row.duration_ms,0,86400000),errorCode:safeCode(row.error_code,/^[A-Z][A-Z0-9_]{0,99}$/),httpStatus:optionalInt(row.http_status,100,599),
    providerErrorCode:provider?safeCode(row.provider_error_code,/^[A-Za-z0-9_.-]{1,80}$/):null,
    providerErrorSubcode:provider?optionalInt(row.provider_error_subcode,0,2147483647):null,
    providerTraceId:provider?safeCode(row.provider_trace_id,/^[A-Za-z0-9_-]{1,128}$/):null}
}
function filters(query={}){
  if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['page','platform','status','operation'].includes(k)))fail('SOCIAL_DIAGNOSTICS_FILTER_INVALID')
  const {page='1',platform='all',status='all',operation='all'}=query
  if(typeof page!=='string'||! /^[1-9]\d{0,3}$/.test(page)||Number(page)>MAX_PAGE||
    (platform!=='all'&&!PLATFORMS.has(platform))||(status!=='all'&&!STATUSES.has(status))||(operation!=='all'&&!OPERATIONS.has(operation)))fail('SOCIAL_DIAGNOSTICS_FILTER_INVALID')
  return {page:Number(page),platform,status,operation}
}
export function createSocialConnectionDiagnosticsRead({db,clock=Date.now}={}){
  if(typeof db?.from!=='function'||typeof clock!=='function')throw new TypeError('SOCIAL_DIAGNOSTICS_READ_DEPENDENCIES')
  async function rows(builder){
    let result
    try{result=await builder.abortSignal(AbortSignal.timeout(3000))}catch{unavailable()}
    if(result?.error||!Array.isArray(result?.data))unavailable()
    return result.data
  }
  function cutoff(){const now=clock();if(!Number.isFinite(now))unavailable();return new Date(now-30*86400000).toISOString()}
  function owned(owner){return db.from(ATTEMPTS).select(ATTEMPT_FIELDS).eq('actor_id',actor(owner)).gte('created_at',cutoff())}
  return Object.freeze({
    async list(owner,query={}){
      const {page,platform,status,operation}=filters(query)
      let q=owned(owner)
      if(platform!=='all')q=q.eq('platform',platform)
      if(status!=='all')q=q.eq('status',status)
      if(operation!=='all')q=q.eq('operation',operation)
      const start=(page-1)*PAGE_SIZE
      const data=await rows(q.order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,start+PAGE_SIZE))
      if(data.length>PAGE_SIZE+1)unavailable()
      return {items:data.slice(0,PAGE_SIZE).map(attempt),page,pageSize:PAGE_SIZE,hasMore:data.length>PAGE_SIZE&&page<MAX_PAGE,retentionDays:30}
    },
    async detail(owner,id){
      if(!uuid(id))fail('SOCIAL_DIAGNOSTICS_ID_INVALID')
      const data=await rows(owned(owner).eq('id',id.toLowerCase()).limit(1))
      if(!data.length)fail('SOCIAL_DIAGNOSTICS_NOT_FOUND',404)
      if(data.length!==1)unavailable()
      const report=attempt(data[0])
      if(report.id.toLowerCase()!==id.toLowerCase())unavailable()
      // Only after an owner-scoped attempt lookup; never query events for a foreign ID.
      const events=await rows(db.from(EVENTS).select(EVENT_FIELDS).eq('attempt_id',report.id).order('created_at',{ascending:true}).order('id',{ascending:true}).limit(MAX_EVENTS+1))
      if(events.length>MAX_EVENTS)unavailable()
      return {attempt:report,events:events.map(event),retentionDays:30}
    }
  })
}

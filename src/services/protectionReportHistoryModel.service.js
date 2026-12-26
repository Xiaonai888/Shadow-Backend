import { protectionRuleCatalog, expectedProtection } from './protectionReportRules.service.js'

export const HISTORY_WINDOW_MS = 15 * 60_000
export const HISTORY_RETENTION_MS = 30 * 86_400_000
export const HISTORY_MAX_RANGE_MS = 86_400_000
export const HISTORY_MAX_ROWS = 192
export const HISTORY_MAX_FINDINGS = 24
export const HISTORY_MAX_BYTES = 20 * 1024 // extra space for PostgreSQL JSONB text formatting
const catalog = protectionRuleCatalog()
const rules = new Map(catalog.map(r=>[r.id,r]))
const routes = new Map(catalog.map(r=>[r.route,r]))
const summaryFields = ['requests','supabase_calls','response_bytes','confirmed_content_responses','review_responses','blocked_responses','rate_limited_responses','finding_groups']
const routeFields = ['requests','supabase_calls','response_bytes','blocked','rate_limited']
const measureFields = ['requests','supabase_calls','response_bytes']
const coverageFields = ['windows_observed','dropped_group_observations','incomplete_requests','list_samples_incomplete']
const findingsAllowed = new Set(['confirmed_uncredentialed_content','review_content_credential','review_member_gate_success','review_uninspected_success','denied_with_supabase_activity'])
const authAllowed = new Set(['reader_middleware','no_authorization','credential_unverified','credential_invalid','reader_jwt_only','non_reader_jwt'])
const payloadAllowed = new Set(['not_observed','content_field_present','no_content_field_observed','unknown_payload','list_sample_incomplete','successful_json'])
const coverageAllowed = new Set(['disabled','no_observations','partial','observed_backend_scope_only'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const iso = value=>new Date(value).toISOString()
const requireValue = (ok,message='Invalid protection history evidence')=>{if(!ok)throw new TypeError(message)}
const isCount = value=>Number.isSafeInteger(value)&&value>=0
const n = (value)=>{requireValue(isCount(value));return value}
const bool = value=>{requireValue(typeof value==='boolean');return value}
const date = value=>{requireValue(typeof value==='string' && Number.isFinite(Date.parse(value)));return Date.parse(value)}
const fields = (o,keys)=>Object.fromEntries(keys.map(k=>[k,n(o?.[k])]))
const zeros = keys=>Object.fromEntries(keys.map(k=>[k,0]))
function add(dst,src,keys){for(const k of keys){const x=dst[k]+src[k];requireValue(Number.isSafeInteger(x),'Protection history counter overflow');dst[k]=x}}
function aligned(value){return Number.isSafeInteger(value)&&value>=0&&value%HISTORY_WINDOW_MS===0}

export function historyRange({from,to},now=Date.now()) {
  const start=date(from),end=date(to)
  requireValue(aligned(start)&&aligned(end)&&end>start&&end-start<=HISTORY_MAX_RANGE_MS&&end<=Math.floor(now/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS,'Choose an aligned closed history range of at most 24 hours')
  requireValue(start>=Math.floor((now-HISTORY_RETENTION_MS)/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS,'History range is outside retention')
  return {from:iso(start),to:iso(end),start,end,expected_windows:(end-start)/HISTORY_WINDOW_MS}
}
export function archiveWindow(end) {
  requireValue(aligned(end)&&end>=HISTORY_WINDOW_MS,'Invalid archive window')
  return {from:iso(end-HISTORY_WINDOW_MS),to:iso(end)}
}
function safeFinding(row,from,to){
  requireValue(rules.has(row?.rule_id)&&findingsAllowed.has(row.finding)&&authAllowed.has(row.auth)&&payloadAllowed.has(row.payload))
  const first=date(row.first_seen_at),last=date(row.last_seen_at)
  requireValue(first>=from&&last>=first&&last<to,'Finding timestamps outside archive window')
  return {rule_id:row.rule_id,finding:row.finding,auth:row.auth,payload:row.payload,member_gate_enabled:bool(row.member_gate_enabled),
    ...fields(row,measureFields),first_seen_at:iso(first),last_seen_at:iso(last)}
}
function safeRoute(row) {
  requireValue(routes.has(row?.route))
  return {rule_id:routes.get(row.route).id,...fields(row,routeFields)}
}
function sortedFindings(rows){
  return [...rows].sort((a,b)=>Number(b.finding==='confirmed_uncredentialed_content')-Number(a.finding==='confirmed_uncredentialed_content')||b.supabase_calls-a.supabase_calls||b.requests-a.requests)
}
function findingKey(row){return [row.rule_id,row.finding,row.auth,row.payload,row.member_gate_enabled].join('|')}
function checkFindingTotals(findings,summary){
  requireValue(findings.length<=summary.finding_groups&&findings.reduce((sum,f)=>sum+f.requests,0)<=summary.requests&&findings.filter(f=>f.finding==='confirmed_uncredentialed_content').reduce((sum,f)=>sum+f.requests,0)<=summary.confirmed_content_responses&&findings.filter(f=>f.finding!=='confirmed_uncredentialed_content').reduce((sum,f)=>sum+f.requests,0)<=summary.review_responses,'Finding counters do not reconcile')
}
function boundedPayload(payload){
  requireValue(Buffer.byteLength(JSON.stringify(payload),'utf8')<=HISTORY_MAX_BYTES,'Protection history payload too large')
  return payload
}

// Contract for the next integration: provide an uncached, exact CLOSED 15-minute
// snapshot from the existing observer. Never call the public live report cache.
export function makeProtectionArchiveRow(report,{from,to,writerId}) {
  const start=date(from),end=date(to)
  requireValue(aligned(start)&&end-start===HISTORY_WINDOW_MS&&uuid.test(writerId))
  requireValue(report?.schema_version===1&&report.mode==='passive_review_only'&&report.window_minutes===15&&date(report.from)===start&&date(report.to)===end-1,'Archive requires exact closed 15-minute evidence')
  const c=report.coverage
  requireValue(coverageAllowed.has(c?.window_coverage))
  const loaded=date(c.monitor_loaded_at)
  const summary=fields(report.summary,summaryFields),counts=fields(c,coverageFields)
  requireValue(counts.windows_observed<=15&&summary.confirmed_content_responses+summary.review_responses<=summary.requests&&summary.blocked_responses<=summary.requests&&summary.rate_limited_responses<=summary.blocked_responses)
  const enabled=bool(c.diagnostic_enabled),gate=bool(c.member_gate_enabled)
  if(!enabled||loaded>=end||(!summary.requests&&!counts.incomplete_requests))return null
  requireValue(Array.isArray(report.findings)&&report.findings.length<=500&&Array.isArray(report.routes)&&report.routes.length<=catalog.length)
  const routeRows=report.routes.map(safeRoute)
  requireValue(new Set(routeRows.map(r=>r.rule_id)).size===routeRows.length)
  requireValue(measureFields.every(k=>routeRows.reduce((sum,r)=>sum+r[k],0)===summary[k])&&routeRows.reduce((sum,r)=>sum+r.blocked,0)===summary.blocked_responses&&routeRows.reduce((sum,r)=>sum+r.rate_limited,0)===summary.rate_limited_responses,'Route counters do not reconcile')
  const all=report.findings.map(row=>safeFinding(row,start,end))
  requireValue(new Set(all.map(findingKey)).size===all.length)
  checkFindingTotals(all,summary)
  const findings=sortedFindings(all).slice(0,HISTORY_MAX_FINDINGS)
  const detailCapped=bool(c.detail_capped)||all.length>findings.length||counts.dropped_group_observations>0||summary.finding_groups>findings.length
  const partial=loaded>start||c.window_coverage!=='observed_backend_scope_only'||counts.incomplete_requests>0||counts.list_samples_incomplete>0||detailCapped
  const payload=boundedPayload({version:1,summary,coverage:{...counts,partial,detail_capped:detailCapped,member_gate_enabled:gate,monitor_loaded_at:iso(loaded)},routes:routeRows.filter(r=>r.requests>0),findings})
  return {window_start:iso(start),window_end:iso(end),writer_id:writerId,payload}
}

// Validate persisted rows again, never trust unknown JSON fields. Preserve
// historical labels by fixed rule IDs; no raw URL/header/body survives storage.
function decodeRow(row,start,end) {
  const from=date(row.window_start),to=date(row.window_end),p=row.payload
  requireValue(aligned(from)&&to-from===HISTORY_WINDOW_MS&&from>=start&&to<=end&&uuid.test(row.writer_id)&&p?.version===1)
  requireValue(Array.isArray(p.routes)&&p.routes.length<=catalog.length&&Array.isArray(p.findings)&&p.findings.length<=HISTORY_MAX_FINDINGS)
  const summary=fields(p.summary,summaryFields),coverage={...fields(p.coverage,coverageFields),partial:bool(p.coverage.partial),detail_capped:bool(p.coverage.detail_capped),member_gate_enabled:bool(p.coverage.member_gate_enabled),monitor_loaded_at:iso(date(p.coverage.monitor_loaded_at))}
  const routeRows=p.routes.map(r=>{requireValue(rules.has(r?.rule_id));return {rule_id:r.rule_id,...fields(r,routeFields)}})
  requireValue(new Set(routeRows.map(r=>r.rule_id)).size===routeRows.length)
  requireValue(measureFields.every(k=>routeRows.reduce((sum,r)=>sum+r[k],0)===summary[k])&&routeRows.reduce((sum,r)=>sum+r.blocked,0)===summary.blocked_responses&&routeRows.reduce((sum,r)=>sum+r.rate_limited,0)===summary.rate_limited_responses&&coverage.windows_observed<=15&&summary.confirmed_content_responses+summary.review_responses<=summary.requests&&summary.blocked_responses<=summary.requests&&summary.rate_limited_responses<=summary.blocked_responses)
  const findings=p.findings.map(r=>safeFinding(r,from,to))
  requireValue(new Set(findings.map(findingKey)).size===findings.length)
  checkFindingTotals(findings,summary)
  return {from,to,writerId:row.writer_id,summary,coverage,routes:routeRows,findings}
}

export function aggregateProtectionHistory({rows,range,truncated=false}) {
  requireValue(Array.isArray(rows)&&rows.length<=HISTORY_MAX_ROWS)
  const summary=zeros(summaryFields),routeTotals=new Map(),findingTotals=new Map(),seen=new Set(),slots=new Set(),writers=new Set()
  const counts=zeros(coverageFields),gates=new Set()
  let duplicates=0,invalid=0,partialRows=0,cappedRows=0
  for(const raw of rows){
    let row
    try{row=decodeRow(raw,range.start,range.end)}catch{invalid++;continue}
    const key=row.from+'|'+row.writerId
    if(seen.has(key)){duplicates++;continue}
    seen.add(key);slots.add(row.from);writers.add(row.writerId);gates.add(row.coverage.member_gate_enabled)
    if(row.coverage.partial)partialRows++
    if(row.coverage.detail_capped)cappedRows++
    add(summary,row.summary,summaryFields);add(counts,row.coverage,coverageFields)
    for(const r of row.routes){
      const prev=routeTotals.get(r.rule_id)||{rule_id:r.rule_id,...zeros(routeFields)}
      add(prev,r,routeFields);routeTotals.set(r.rule_id,prev)
    }
    for(const f of row.findings){
      const key=findingKey(f),prev=findingTotals.get(key)
      if(!prev){findingTotals.set(key,{...f});continue}
      add(prev,f,measureFields)
      if(f.first_seen_at<prev.first_seen_at)prev.first_seen_at=f.first_seen_at
      if(f.last_seen_at>prev.last_seen_at)prev.last_seen_at=f.last_seen_at
    }
  }
  const all=sortedFindings([...findingTotals.values()]),findings=all.slice(0,500).map(f=>{
    const r=rules.get(f.rule_id)
    return {...f,section:r.section,route:r.route,classification:f.finding==='confirmed_uncredentialed_content'?'confirmed':'review',expected:expectedProtection(r,f.member_gate_enabled),source_file:r.source,configured_limit_source:r.limit}
  })
  // finding_groups summed across snapshots are not distinct, do not mislabel.
  summary.finding_groups_observed_across_windows=summary.finding_groups
  delete summary.finding_groups
  const missing=range.expected_windows-slots.size
  return {history_schema_version:1,mode:'passive_review_only',from:range.from,to:range.to,summary,findings,
    routes:[...routeTotals.values()].map(r=>({...r,route:rules.get(r.rule_id).route,section:rules.get(r.rule_id).section})),
    coverage:{status:!seen.size?'no_stored_observations':missing||partialRows||cappedRows||invalid||truncated||writers.size>1||all.length>findings.length?'partial':'stored_backend_scope_only',
      partial:!seen.size||Boolean(missing||partialRows||cappedRows||invalid||truncated||writers.size>1||all.length>findings.length),expected_windows:range.expected_windows,stored_windows:slots.size,missing_windows:missing,stored_writer_windows:seen.size,writer_count:writers.size,
      duplicate_rows_ignored:duplicates,invalid_rows:invalid,partial_rows:partialRows,capped_rows:cappedRows,query_capped:Boolean(truncated),detail_capped:cappedRows>0||all.length>findings.length,member_gate_states:[...gates],...counts,
      notes:['Missing windows may mean no activity, restart, disabled monitoring, or failed archive; they are not verified zero traffic.','Writers are process instances; known distinct writer-windows are additive, but deployment-wide completeness is unknown.','Supabase calls and bytes are observed diagnostic counts, not billed cost.','Existing repeat/cache signals remain in System Control and are not duplicated in this history.','Historical policy labels are rendered from the current rule catalog; window gate state is the capture setting, not proof of its state for every request. No raw content or credentials are stored.']}}
}

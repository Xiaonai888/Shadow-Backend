import { resourceCostRange } from './resourceCostMath.service.js'
import { readSharedMonitoringRows } from './sharedMonitoring/sharedMonitoringRows.service.js'
import { sharedMonitoringRenderServiceIds } from './sharedMonitoring/sharedMonitoringRender.service.js'
import { unpackStoredResourceCostAttribution } from './resourceCostAttributionStorage.service.js'

const HOUR = 3600000
const DAY = 24 * HOUR
const QUARTER = HOUR / 4
const ICT = 7 * HOUR
const MAX_GROUPS = 2000
const TOP = 30
const RENDER_FIELDS = ['total_bytes', 'http_response_bytes', 'service_initiated_bytes', 'websocket_response_bytes', 'private_link_bytes']
const iso = n => new Date(n).toISOString()
const date = n => iso(n + ICT).slice(0, 10)
const number = n => n == null || n === '' || !Number.isSafeInteger(Number(n)) || Number(n) < 0 ? null : Number(n)
const text = (v, fallback = 'UNKNOWN') => String(v ?? fallback).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180) || fallback
const safePath = v => text(v).split(/[?#]/, 1)[0].replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ':id').replace(/\/(?:\d+|[0-9a-f]{20,}|[^/\s]*@[^/\s]*|[A-Za-z0-9_-]{48,})(?=\/|$)/gi, '/:id')
const counters = () => ({ count: 0, bytes: 0, errors: 0 })
function add(a, b) {
  for (const k of ['count','bytes','errors']) {
    const next = a[k] + (number(b[k]) ?? 0)
    if (!Number.isSafeInteger(next)) throw new RangeError('Usage counter overflow.')
    a[k] = next
  }
  return a
}
function metricAdd(a, k, value) {
  const n = number(value)
  if (n === null) return
  const next = (a[k] ?? 0) + n
  if (!Number.isSafeInteger(next)) throw new RangeError('Render counter overflow.')
  a[k] = next
}
function renderBucket() {
  return { ...Object.fromEntries(RENDER_FIELDS.map(k => [k, null])), observed_service_hours: 0, breakdown_service_hours: 0 }
}
function rank(rows, key, limit) {
  return [...rows].sort((a,b) => b[key] - a[key] || b.bytes - a.bytes || a.route.localeCompare(b.route)).slice(0,limit)
}
function routeCounter() {
  const groups = new Map()
  const other = counters(), unknown = counters(), overflow = counters()
  const dimensions = new Map()
  const total = counters()
  let limited = false
  function consume(row) {
    const v = { count: number(row.count) ?? 0, bytes: number(row.bytes) ?? 0, errors: number(row.errors) ?? 0 }
    add(total,v)
    const kind = text(row.kind,'unknown'), direction = ['inbound','outbound'].includes(row.direction) ? row.direction : kind === 'http_response' ? 'outbound' : 'unknown'
    const dependency = text(row.dependency), feature = text(row.feature,'unknown'), entry_point = text(row.entry_point,'unknown_entry')
    const d = { kind,direction,dependency,feature,entry_point }
    const dk = JSON.stringify(d)
    if (!dimensions.has(dk) && dimensions.size >= MAX_GROUPS) {
      const k = 'OVERFLOW'
      if (!dimensions.has(k)) dimensions.set(k,{ kind:'mixed',direction:'unknown',dependency:'OTHER',feature:'OTHER',entry_point:'unknown_entry',...counters() })
      add(dimensions.get(k),v)
    } else {
      if (!dimensions.has(dk)) dimensions.set(dk,{...d,...counters()})
      add(dimensions.get(dk),v)
    }
    const classification = text(row.classification,'not_recorded')
    const route = safePath(row.route)
    if (classification !== 'exact_route' || route === 'UNKNOWN' || route === 'NOT RECORDED' || route === 'FEATURE ONLY') {
      add(classification === 'not_recorded' || kind === 'unclassified' ? unknown : other,v)
      return
    }
    const item = {...d,route,target:safePath(row.target)}
    const key = JSON.stringify(item)
    if (!groups.has(key) && groups.size >= MAX_GROUPS) {
      limited = true
      add(overflow,v)
      return
    }
    if (!groups.has(key)) groups.set(key,{...item,...counters()})
    add(groups.get(key),v)
  }
  function finish() {
    const rows = [...groups.values()]
    const byBytes = rank(rows,'bytes',TOP)
    const byRequests = rank(rows,'count',TOP)
    const background = rank(rows.filter(r=>r.entry_point === 'background' || r.route === 'BACKGROUND'),'bytes',20)
    const selected = new Set([...byBytes,...byRequests,...background])
    const omitted = counters()
    for (const r of rows) if (!selected.has(r)) add(omitted,r)
    return { byBytes,byRequests,background,totals:total,other,unknown,overflow,omitted,limited,features:[...dimensions.values()].sort((a,b)=>b.bytes-a.bytes).slice(0,30),featureTotals: [...dimensions.values()].reduce(add,counters()) }
  }
  return { consume,finish }
}
function consumeWindow(row, route, hour) {
  const expected = {count:number(row.request_count),bytes:number(row.bytes),errors:number(row.errors)}
  if (Object.values(expected).some(v=>v===null)) throw new Error('Invalid monitoring window counters.')
  const a = unpackStoredResourceCostAttribution(row.attribution)
  const raw = a?.version === 1 && Array.isArray(a.rows) ? a.rows : []
  const listed = raw.reduce((s,r)=>add(s,r),counters())
  if (Object.keys(expected).some(k=>listed[k]>expected[k])) {
    route.consume({...expected,classification:'not_recorded',kind:'unclassified'})
    add(hour,expected)
    return false
  }
  for (const r of raw) route.consume(r)
  const missing = Object.fromEntries(Object.keys(expected).map(k=>[k,expected[k]-listed[k]]))
  if (Object.values(missing).some(Boolean)) route.consume({...missing,classification:'not_recorded',kind:'unclassified'})
  add(hour,expected)
  return raw.length>0 || Object.values(expected).every(v=>v===0)
}
export async function getResourceCostCompactData({from,to,asOf=new Date(),checkpoint=()=>{},onProgress=()=>{},client=null,readRows=readSharedMonitoringRows,serviceIds=null}={}) {
  const range = resourceCostRange(from,to,31)
  const start = Date.parse(range.from), end = Math.min(Date.parse(range.to),Number(new Date(asOf)))
  if (!Number.isFinite(end) || end<=start) throw new RangeError('Report range has no elapsed time.')
  const db = client || (await import('../config/supabase.js')).supabase
  const cutoff = Math.floor((Number(new Date(asOf))-7*DAY)/HOUR)*HOUR
  const route = routeCounter()
  const days=[], hours=[], issues=[]
  const ids = new Set(serviceIds ?? sharedMonitoringRenderServiceIds())
  const configured = [...ids]
  const renderServices = new Map()
  const dayStart = Math.floor((start+ICT)/DAY)*DAY-ICT
  const nDays = Math.ceil((end-dayStart)/DAY)
  const boundaryDays = []
  // Progress measures completed collection work, not elapsed time or coverage.
  // Preserve the existing 5–60 collection range used by the report job.
  let lastCollectionProgress = -1
  const reportDayProgress = (index, fraction) => {
    const progress = Math.floor(5 + 55 * (index + Math.max(0, Math.min(1, fraction))) / nDays)
    if (progress <= lastCollectionProgress) return
    lastCollectionProgress = progress
    onProgress('collecting_data', progress)
  }
  const sourceFailure = (source, day, error) => {
    if (error?.code === 'RESOURCE_COST_BUSY') throw error
    issues.push({source,day,status:'partial_or_unavailable'})
    console.warn('RESOURCE_COST_COMPACT_SOURCE_ERROR:', JSON.stringify({source,day,code:String(error?.code||error?.name||'UNKNOWN').slice(0,80)}))
  }
  for (let d=dayStart,index=0;d<end;d+=DAY,index++) {
    checkpoint()
    const lo=Math.max(start,d), hi=Math.min(end,d+DAY), day=date(d)
    const full=lo===d&&hi===d+DAY
    reportDayProgress(index,0)
    if (!full) boundaryDays.push(day)
    const byHour = new Map()
    for (let h=Math.floor(lo/HOUR)*HOUR;h<hi;h+=HOUR) byHour.set(h,{hour_utc:iso(h),hour_ict:iso(h+ICT).slice(0,16).replace('T',' '),...renderBucket(),application_count:null,application_bytes:null,application_errors:null,application_windows:0,application_attribution_windows:0})
    const render=renderBucket()
    const seenRender = new Set()
    const rFrom=Math.ceil(lo/HOUR)*HOUR, rTo=Math.floor(hi/HOUR)*HOUR
    let renderFailed=false
    if (rTo>rFrom) try {
      await readRows({table:'render_bandwidth_hourly',columns:'service_id,hour_start,total_bytes,http_response_bytes,service_initiated_bytes,websocket_response_bytes,private_link_bytes,breakdown_available',timeField:'hour_start',from:iso(rFrom),to:iso(rTo),tieBreakers:['service_id'],pageSize:100,beforePage:checkpoint,onPage:page=>{
        for (const row of page) {
          const h=Date.parse(row.hour_start), id=text(row.service_id), bucket=byHour.get(h), key=`${id}|${h}`
          if (!bucket || number(row.total_bytes)===null || !/^srv-[a-z0-9-]+$/i.test(id) || seenRender.has(key) || seenRender.size>=5000 || (!renderServices.has(id) && renderServices.size>=100)) throw new Error('Invalid or excessive Render service-hour rows.')
          seenRender.add(key); ids.add(id)
          if (!renderServices.has(id)) renderServices.set(id,{service_id:id,...renderBucket()})
          const breakdown=row.breakdown_available===true && RENDER_FIELDS.slice(1).every(k=>number(row[k])!==null)
          for (const target of [bucket,render,renderServices.get(id)]) {
            metricAdd(target,'total_bytes',row.total_bytes); target.observed_service_hours++
            if (breakdown) {target.breakdown_service_hours++; for (const k of RENDER_FIELDS.slice(1)) metricAdd(target,k,row[k])}
          }
        }
        checkpoint()
      }},db)
    } catch(e) {renderFailed=true;sourceFailure('render_hourly',day,e)}
    reportDayProgress(index,0.15)
    const expectedApp=Math.max(0,Math.floor(Math.min(hi,cutoff)/HOUR)-Math.ceil(lo/HOUR))+Math.max(0,Math.floor(hi/QUARTER)-Math.ceil(Math.max(lo,cutoff)/QUARTER))
    const observedApp=counters()
    let appWindows=0, attributionWindows=0, appFailed=false
    const seenApp=new Set()
    async function readApplication(table,timeField,endField,a,b,step,filters={}) {
      const a0=Math.ceil(a/step)*step,b0=Math.floor(b/step)*step
      if (a0>=b0) return
      await readRows({table,columns:`${timeField},${endField},request_count,bytes,errors,attribution:payload->resource_cost_attribution`,timeField,from:iso(a0),to:iso(b0),filters,pageSize:8,beforePage:checkpoint,onPage:page=>{
        for (const row of page) {
          const w=Date.parse(row[timeField]), endW=Date.parse(row[endField]), bucket=byHour.get(Math.floor(w/HOUR)*HOUR)
          if (!bucket || w<a0 || endW>b0 || endW-w!==step || seenApp.has(w)) throw new Error('Invalid or overlapping application windows.')
          seenApp.add(w)
          const h=counters()
          const attributed=consumeWindow(row,route,h)
          add(observedApp,h); appWindows++; attributionWindows+=Number(attributed)
          for (const [k,v] of Object.entries(h)) metricAdd(bucket,`application_${k}`,v)
          bucket.application_windows++; bucket.application_attribution_windows+=Number(attributed)
        }
        checkpoint()
        // Report only after consuming the page; do not count missing windows as observed.
        if (expectedApp>0) reportDayProgress(index,0.15+0.70*Math.min(0.99,appWindows/expectedApp))
      }},db)
    }
    try {
      if (lo<cutoff) await readApplication('system_usage_rollups','bucket_start','bucket_end',lo,Math.min(hi,cutoff),HOUR,{granularity:'hour'})
      if (hi>cutoff) await readApplication('system_usage_snapshots','window_start','window_end',Math.max(lo,cutoff),hi,QUARTER)
    } catch(e) {appFailed=true;sourceFailure('application',day,e)}
    reportDayProgress(index,0.85)
    let saved=null, invoice=null, snapshot=null
    if (full) {
      try {
        const result=await db.from('system_usage_daily_summaries').select('totals,coverage').eq('summary_date',day).eq('source_kind','observed_aggregates').maybeSingle()
        if (result.error) throw result.error
        saved=result.data
      } catch(e) {sourceFailure('daily_summary',day,e)}
      reportDayProgress(index,0.925)
      try {
        const result=await db.from('resource_cost_daily_snapshots').select('status,payload').eq('snapshot_date',day).maybeSingle()
        if (result.error) throw result.error
        snapshot=result.data?.payload
        const v=snapshot?.invoiced_cost_usd
        invoice=typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null
      } catch(e) {sourceFailure('daily_snapshot',day,e)}
    }
    days.push({date:day,period_start:iso(lo),period_end:iso(hi),full_day:full,...render,archived_render_bytes:number(snapshot?.render_total_bytes),archived_render_observed_hours:number(snapshot?.render_observed_service_hours),archived_render_coverage:snapshot?.render_coverage??'missing',render_failed:renderFailed,expected_hour_slots:Math.max(0,(rTo-rFrom)/HOUR),application_count:appWindows?observedApp.count:null,application_bytes:appWindows?observedApp.bytes:null,application_errors:appWindows?observedApp.errors:null,application_windows:appWindows,expected_application_windows:expectedApp,application_attribution_windows:attributionWindows,application_status:appFailed?'partial_or_unavailable':appWindows===0?'missing':appWindows===expectedApp&&attributionWindows===appWindows?'observed_windows':'partial',saved_daily_count:number(saved?.totals?.count),saved_daily_bytes:number(saved?.totals?.bytes),saved_daily_errors:number(saved?.totals?.errors),saved_daily_coverage:saved?.coverage?.status??'missing',verified_invoice_usd:invoice})
    for (const h of byHour.values()) hours.push(h)
    reportDayProgress(index,1)
    checkpoint()
  }
  for (const day of days) {
    day.expected_service_hours=day.expected_hour_slots*ids.size
    day.render_status=day.render_failed?'partial_or_unavailable':!day.observed_service_hours?'missing':day.observed_service_hours!==day.expected_service_hours?'partial':day.breakdown_service_hours!==day.observed_service_hours?'partial_breakdown':'observed_hours'
    const archiveBetter=day.full_day&&day.archived_render_bytes!==null&&(day.total_bytes===null||(day.archived_render_observed_hours??0)>day.observed_service_hours)
    day.selected_render_bytes=archiveBetter?day.archived_render_bytes:day.total_bytes
    day.selected_render_source=archiveBetter?'saved_daily_snapshot':day.total_bytes!==null?'hourly_measurements':'missing'
  }
  const attribution=route.finish()
  const totalRender=days.reduce((a,d)=>{metricAdd(a,'total_bytes',d.total_bytes);return a},{total_bytes:null}).total_bytes
  const selectedRender=days.reduce((a,d)=>{metricAdd(a,'total_bytes',d.selected_render_bytes);return a},{total_bytes:null}).total_bytes
  return {period:{from:iso(start),to:iso(end)},days,hours,selectedRender,services:[...renderServices.values()],attribution,totalRender,coverage:{version:1,configured_services:configured,observed_service_ids:[...renderServices.keys()],service_inventory_verified:false,boundary_days:boundaryDays,issues,application_attribution_is_not_billing:true,render_and_application_bytes_must_not_be_added:true,ranking_limited:attribution.limited,source_detail_already_capped:true,historical_cpu_ram:'not_available_in_selected_sources',verified_invoice_available:days.some(d=>d.verified_invoice_usd!==null),archived_render_policy:'A full-day archive may replace hourly totals if it has more observed hours; never add both.',window_policy:'Only whole stored windows included; partial boundary windows omitted.',daily_summary_policy:'Independent full-day totals, not added to window totals.'}}
}

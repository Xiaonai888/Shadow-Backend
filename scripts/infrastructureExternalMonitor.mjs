import { buildInfrastructureTargets } from '../src/services/infrastructureDiagnostics/targets.js'
import { probeInfrastructureTarget } from '../src/services/infrastructureDiagnostics/probe.service.js'
import { classifyInfrastructure } from '../src/services/infrastructureDiagnostics/classifier.js'
import { setTimeout as delay } from 'node:timers/promises'

const publicKinds = new Set(['html','health','stories','image','dns','cdn_samples'])
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : 'UNVERIFIED'
// Public endpoint monitoring only. Never load Supabase/R2 credentials or report raw headers.
export async function runExternalMonitor({env=process.env, probe=probeInfrastructureTarget, sleep=delay, now=Date.now}={}) {
  const targets=buildInfrastructureTargets(env).filter(t=>publicKinds.has(t.kind))
  async function batch(items){
    let cursor=0
    const results=new Array(items.length)
    async function worker(){
      while(cursor<items.length){
        const i=cursor++, target=items[i]
        let p
        try {p=await probe(target,{env:{},timeoutMs:8000})} catch {p={status:'UNKNOWN',code:'EXECUTION_ERROR'}}
        results[i]={id:target.id,status:['HEALTHY','FAILED','UNKNOWN'].includes(p?.status)?p.status:'UNKNOWN',code:safeCode(p?.code),http_status:Number.isInteger(p?.http_status)&&p.http_status>=100&&p.http_status<=599?p.http_status:null,latency_ms:Number.isFinite(p?.latency_ms)&&p.latency_ms>=0?Math.round(p.latency_ms):null}
        if (target.id==='cdn_delivery' && [p?.sample_count,p?.healthy_count,p?.failed_count,p?.unknown_count].every(n=>Number.isInteger(n)&&n>=0&&n<=3) && p.sample_count===p.healthy_count+p.failed_count+p.unknown_count) {
          for (const key of ['sample_count','healthy_count','failed_count','unknown_count']) results[i][key]=p[key]
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,items.length)},worker))
    return results
  }
  const first=await batch(targets), firstAt=new Date(now()).toISOString()
  const failed=new Set(first.filter(p=>p.status==='FAILED').map(p=>p.id))
  let second=[],secondAt=null
  if(failed.size){await sleep(60000);second=await batch(targets.filter(t=>failed.has(t.id)));secondAt=new Date(now()).toISOString()}
  const repeats=new Map(second.map(p=>[p.id,p]))
  // Keep raw canary evidence, but a single file cannot fail the external job.
  // A repeat failure of the independent multi-image check can still fail it.
  const confirmed=first.filter(p=>p.id!=='cdn_image'&&p.status==='FAILED'&&repeats.get(p.id)?.status==='FAILED').map(p=>p.id)
  const effective=first.map(p=>!failed.has(p.id)?p:confirmed.includes(p.id)?repeats.get(p.id):{...p,status:'UNKNOWN',code:p.id==='cdn_image'&&repeats.get(p.id)?.status==='FAILED'?'SINGLE_CANARY_FAILURE':'FAILURE_NOT_CONFIRMED'})
  return {schema_version:1,scope:'github-actions-external-public-network',measured_at:firstAt,rechecked_at:secondAt,status:confirmed.length?'FAILED':effective.some(p=>p.status==='UNKNOWN')?'PARTIAL':'HEALTHY',confirmed_failed_checks:confirmed,first_checks:first,rechecks:second,diagnosis:classifyInfrastructure(effective),limitations:['Public HTTP/DNS only; no privileged database, R2 object or configuration checks.','No browser JavaScript execution.','Two failures from the same runner confirm an observed symptom, not a provider outage. A single failed canary is partial evidence only.','GitHub schedules can be delayed or disabled; no cross-run incident deduplication.'],automatic_repair:false}
}

import { execFileSync } from 'node:child_process'
import { readFile, writeFile, appendFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { criticalAlertChecks, criticalProbeObservation } from '../src/services/infrastructureDiagnostics/alertProbePolicy.js'

const CHECKS = criticalAlertChecks('public')
const STATE_NAME='shadow-external-alert-state-v1'
const STATE_FILE='InfrastructureExternalAlertState.json'
const PLAN_FILE='InfrastructureExternalAlertPlan.json'
const WORKFLOW='shadow-infrastructure-external.yml'
const REPO='Xiaonai888/Shadow-Backend'
const validRun=v=>typeof v==='string' && /^\d{1,20}$/.test(v)
const validTime=v=>typeof v==='string' && Number.isFinite(Date.parse(v))

export function validateState(value) {
  if(value?.version!==1 || !['HEALTHY','OUTAGE'].includes(value.status) || !validTime(value.observed_at) || !validRun(value.run_id)) throw Error('INVALID_ALERT_STATE')
  return {version:1,status:value.status,observed_at:value.observed_at,run_id:value.run_id}
}

// Only verified repeated public failures count. A lone canary failure, a protected
// preview, or a missing check is not evidence of a major service outage.
export function publicObservation(report,now=Date.now()) {
  const at=Date.parse(report?.measured_at)
  if(report?.scope!=='github-actions-external-public-network' || !Number.isFinite(at) || at<now-15*60000 || at>now+60000 || !Array.isArray(report.first_checks) || !Array.isArray(report.rechecks) || !Array.isArray(report.confirmed_failed_checks)) throw Error('INVALID_EXTERNAL_REPORT')
  const first=new Map(report.first_checks.map(p=>[p?.id,criticalProbeObservation(p)]))
  const second=new Map(report.rechecks.map(p=>[p?.id,criticalProbeObservation(p)]))
  const confirmed=new Set(report.confirmed_failed_checks)
  const failed=[...CHECKS.keys()].filter(id=>first.get(id)==='FAILED' && second.get(id)==='FAILED' && confirmed.has(id))
  if(failed.length){
    const rechecked=Date.parse(report.rechecked_at)
    if(!Number.isFinite(rechecked)||rechecked-at<59000||rechecked>now+60000)throw Error('INVALID_RECHECK_TIME')
    return {status:'OUTAGE',failed,at:new Date(rechecked).toISOString()}
  }
  return {status:[...CHECKS.keys()].every(id=>first.get(id)==='HEALTHY')?'HEALTHY':'UNKNOWN',failed:[],at:new Date(at).toISOString()}
}

export function planExternalAlert({report,previous=null,initialize=false,runId,now=Date.now()}) {
  if(!validRun(runId))throw Error('INVALID_RUN_ID')
  const observation=publicObservation(report,now)
  const old=previous===null?null:validateState(previous)
  if(!old){
    // Initial state is explicit and silent. Never initialize during an outage.
    if(!initialize || observation.status!=='HEALTHY')throw Error('HEALTHY_MANUAL_INITIALIZATION_REQUIRED')
    return {state:{version:1,status:'HEALTHY',observed_at:observation.at,run_id:runId},alert:null}
  }
  if(Date.parse(observation.at)<=Date.parse(old.observed_at)||observation.status==='UNKNOWN')return {state:old,alert:null}
  const state={version:1,status:observation.status,observed_at:observation.at,run_id:runId}
  if(old.status===state.status)return {state,alert:null}
  return {state,alert:{kind:state.status,failed:observation.failed,at:observation.at}}
}

export function formatExternalAlert(alert) {
  if(!alert||!validTime(alert.at)||!Array.isArray(alert.failed)||alert.failed.some(id=>!CHECKS.has(id)))throw Error('INVALID_ALERT_PLAN')
  if(alert.kind==='OUTAGE'&&alert.failed.length)return ['🚨 Shadow external infrastructure incident',...([...new Set(alert.failed)].map(id=>`• ${CHECKS.get(id)}: FAILED`)),`Measured: ${alert.at}`,'Repeated public checks failed from GitHub Actions. Provider root cause is not yet confirmed.'].join('\n')
  if(alert.kind==='HEALTHY'&&!alert.failed.length)return ['✅ Shadow external infrastructure recovered','All monitored critical public checks are healthy.',`Measured: ${alert.at}`].join('\n')
  throw Error('INVALID_ALERT_PLAN')
}

// No provider credentials, user data, chat IDs or Telegram tokens in persisted state.
async function readBounded(path,max=65536) {
  const info=await stat(path)
  if(!info.isFile()||info.size>max)throw Error('INVALID_STATE_FILE')
  return JSON.parse(await readFile(path,'utf8'))
}
function gh(args){return execFileSync('gh',args,{encoding:'utf8',timeout:12000,maxBuffer:1024*1024,stdio:['ignore','pipe','ignore']})}
function verifyContext(env){
  if(env.GITHUB_REPOSITORY!==REPO||env.GITHUB_REF!=='refs/heads/main'||!['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)||env.GITHUB_RUN_ATTEMPT!=='1'||!validRun(env.GITHUB_RUN_ID))throw Error('UNAPPROVED_WORKFLOW_CONTEXT')
}
async function loadPrevious(env){
  // Select only state artifacts from this workflow on main, never from PRs or forks.
  const base=`repos/${REPO}/actions`
  const runs=JSON.parse(gh(['api',`${base}/workflows/${WORKFLOW}/runs?branch=main&status=completed&per_page=20`]))
  if(!Array.isArray(runs.workflow_runs))throw Error('INVALID_WORKFLOW_LIST')
  for(const run of runs.workflow_runs){
    const id=String(run.id)
    if(!validRun(id)||id===env.GITHUB_RUN_ID||run.head_branch!=='main'||!['schedule','workflow_dispatch'].includes(run.event)||run.head_repository?.full_name!==REPO)continue
    const result=JSON.parse(gh(['api',`${base}/runs/${id}/artifacts?name=${STATE_NAME}&per_page=10`]))
    if(!Array.isArray(result.artifacts)||Number(result.total_count)>10)throw Error('INVALID_ARTIFACT_LIST')
    const items=result.artifacts.filter(a=>a.name===STATE_NAME&&!a.expired)
    if(!items.length)continue
    if(items.length!==1||!(items[0].size_in_bytes>0&&items[0].size_in_bytes<65536))throw Error('INVALID_STATE_ARTIFACT')
    const dir=await mkdtemp(join(tmpdir(),'shadow-infra-state-'))
    try{
      gh(['run','download',id,'--repo',REPO,'--name',STATE_NAME,'--dir',dir])
      return validateState(await readBounded(join(dir,STATE_FILE),4096))
    }finally{await rm(dir,{recursive:true,force:true})}
  }
  return null
}

async function prepare(env){
  verifyContext(env)
  if(env.ALERT_DESTINATION_CONFIGURED!=='true')throw Error('TELEGRAM_DESTINATION_NOT_CONFIGURED')
  const report=await readBounded('InfrastructureExternalHealth.json')
  const previous=await loadPrevious(env)
  const result=planExternalAlert({report,previous,initialize:env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.INITIALIZE_ALERT_STATE==='true',runId:env.GITHUB_RUN_ID})
  await writeFile(STATE_FILE,JSON.stringify(result.state)+'\n',{flag:'wx'})
  if(result.alert)await writeFile(PLAN_FILE,JSON.stringify(result.alert)+'\n',{flag:'wx'})
  await appendFile(env.GITHUB_OUTPUT,`notify=${Boolean(result.alert)}\n`)
  console.log(result.alert?'ALERT_TRANSITION_PREPARED':'NO_ALERT_TRANSITION')
}

export async function sendExternalTelegram(alert,{env=process.env,fetchImpl=globalThis.fetch}={}){
  const token=env.SHADOW_INFRA_EXTERNAL_BOT_TOKEN,chat=env.SHADOW_INFRA_EXTERNAL_CHAT_ID
  if(typeof token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(token)||typeof chat!=='string'||!/^[-]?\d+$/.test(chat))throw Error('TELEGRAM_DESTINATION_NOT_CONFIGURED')
  const text=formatExternalAlert(alert)
  try{
    const r=await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chat,text,link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(12000)})
    const result=await r.json()
    if(!r.ok||result?.ok!==true)throw Error('UNCONFIRMED')
  }catch{throw Error('TELEGRAM_DELIVERY_UNCONFIRMED')}
}
async function send(env){verifyContext(env);await sendExternalTelegram(await readBounded(PLAN_FILE,4096),{env});console.log('ALERT_SENT')}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv[2]==='prepare')await prepare(process.env)
    else if(process.argv[2]==='send')await send(process.env)
    else throw Error('INVALID_COMMAND')
  }catch(e){
    // Never print fetch exceptions, CLI stderr, URLs, credentials or raw responses.
    const allowed=new Set(['HEALTHY_MANUAL_INITIALIZATION_REQUIRED','TELEGRAM_DESTINATION_NOT_CONFIGURED','TELEGRAM_DELIVERY_UNCONFIRMED','INVALID_EXTERNAL_REPORT','INVALID_ALERT_STATE','UNAPPROVED_WORKFLOW_CONTEXT'])
    console.error(allowed.has(e?.message)?e.message:'EXTERNAL_ALERT_EXECUTION_FAILED')
    process.exitCode=1
  }
}

import { createHash } from 'node:crypto'

const CRITICAL = new Map([
  ['reader_domain','Reader website'], ['admin_domain','Admin website'],
  ['render_health','Backend health'], ['public_api','Public story API'],
  ['supabase_db','Database query'], ['cdn_dns','CDN DNS'],
])
const hash = value => createHash('sha256').update(String(value)).digest('hex')
const safeText = (v, max=100) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const validId = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
const safeCode = v => typeof v === 'string' && /^[A-Z0-9_]{1,100}$/.test(v) ? v : 'UNSPECIFIED'
const iso = n => new Date(n).toISOString()

// A missing individual canary is NOT sufficient evidence of a major CDN outage.
// Only confirmed active critical incidents may trigger an infrastructure alert.
export function buildInfrastructureAlert(report, now=Date.now(), {externalOwnsPublic=false}={}) {
  // When external alerts are verified and enabled, they own public outage transitions.
  // Backend retains its private database check and login/security alerts.
  const critical=externalOwnsPublic ? new Map([['supabase_db',CRITICAL.get('supabase_db')]]) : CRITICAL
  const at=Date.parse(report?.measured_at)
  if (!Number.isFinite(at)||at<now-15*60000||at>now+60000||report?.history?.persistence?.status!=='HEALTHY') return null
  const active=report?.history?.incidents?.active
  const probes=report?.probes
  if(!Array.isArray(active)||!Array.isArray(probes)) return null
  const checks=new Map(probes.map(p=>[p?.id,p]))
  const confirmed=active.filter(a=>critical.has(a?.check_id))
  if(confirmed.length){
    // At least one currently failed critical check, not an unverified stale incident.
    const failed=confirmed.filter(a=>checks.get(a.check_id)?.status==='FAILED')
    if(!failed.length)return null
    const ids=failed.map(a=>a.check_id).sort()
    const findings=(report?.diagnosis?.findings||[]).filter(f=>Array.isArray(f?.evidence)&&f.evidence.some(id=>ids.includes(id)))
    const codes=[...new Set(findings.map(f=>safeCode(f.code)))].slice(0,3)
    return {scope:'infrastructure',kind:'OUTAGE',key:hash(`OUTAGE:${at}`),at:iso(at),text:['🚨 <b>Shadow infrastructure incident</b>', ...ids.map(id=>`• ${critical.get(id)}: FAILED`),...(codes.length?['Diagnostic signals: '+codes.join(', ')]:[]),'Confirmed repeated probe failure; root cause may still be unverified.',`Measured: ${iso(at)}`,'Check System Control → Infrastructure Health.'].join('\n')}
  }
  // Recovery is never inferred from UNKNOWN, missing, or failed critical probes.
  if([...critical.keys()].some(id=>checks.get(id)?.status!=='HEALTHY'))return null
  return {scope:'infrastructure',kind:'RECOVERY',key:hash(`RECOVERY:${at}`),at:iso(at),text:['✅ <b>Shadow infrastructure recovered</b>',externalOwnsPublic?'Private database check recovered.':'All critical checks in this monitor are healthy.',`Measured: ${iso(at)}`,'Check System Control for remaining non-critical findings.'].join('\n')}
}

export function createImportantAlerts({env=process.env,claim,send,now=Date.now,log=()=>{}}={}) {
  let observedKind=null, pending=null
  const configured=()=>env.SHADOW_INFRA_TELEGRAM_ENABLED==='true' && Boolean(env.TELEGRAM_BOT_TOKEN && (env.SHADOW_INFRA_TELEGRAM_CHAT_ID||env.TELEGRAM_ADMIN_CHAT_ID))
  const skip=code=>({sent:false,code})
  async function deliver(event){
    if(!configured())return skip('DISABLED_OR_NOT_CONFIGURED')
    try {
      const won=await claim(event)
      if(won!==true)return skip('SUPPRESSED')
    }catch{log('INFRA_ALERT_CLAIM_FAILED');return skip('CLAIM_FAILED')}
    // Claim BEFORE send. On ambiguous delivery, do not resend automatically.
    try {
      const result=await send(event.text,{chat_id:env.SHADOW_INFRA_TELEGRAM_CHAT_ID||env.TELEGRAM_ADMIN_CHAT_ID})
      if(result?.ok===true)return {sent:true,code:'SENT'}
    }catch{}
    log('INFRA_ALERT_DELIVERY_UNCONFIRMED')
    return skip('DELIVERY_UNCONFIRMED')
  }
  async function infrastructure(report){
    if(!configured())return skip('DISABLED_OR_NOT_CONFIGURED')
    const event=buildInfrastructureAlert(report,now(),{externalOwnsPublic:env.SHADOW_INFRA_EXTERNAL_ALERTS_ENABLED==='true'})
    if(!event)return skip('NO_CONFIRMED_TRANSITION')
    if(pending)return skip('RUNNING')
    if(observedKind===event.kind)return skip('UNCHANGED')
    pending=deliver(event)
    try{const result=await pending;if(result.code!=='CLAIM_FAILED'&&result.code!=='DISABLED_OR_NOT_CONFIGURED')observedKind=event.kind;return result}finally{pending=null}
  }
  async function login({adminId,sessionId,deviceId,role,deviceLabel}={}){
    if(!configured())return skip('DISABLED_OR_NOT_CONFIGURED')
    if(![adminId,sessionId,deviceId].every(validId))return skip('INVALID_LOGIN_EVENT')
    const at=iso(now())
    const actorRole=['owner','admin','staff'].includes(String(role).toLowerCase())?String(role).toLowerCase():'admin'
    return deliver({scope:`login_${hash(`${adminId}:${deviceId}`)}`,kind:'LOGIN',key:hash(sessionId),at,text:['🔐 <b>Shadow Admin login</b>',`Role: ${actorRole}`,`Device: ${safeText(deviceLabel||'Unknown device')}`,`Time: ${at}`,'An authenticated admin session was issued.'].join('\n')})
  }
  async function security({adminId,alertType,deviceId}={}){
    if(!configured())return skip('DISABLED_OR_NOT_CONFIGURED')
    if(!validId(adminId)||!['new_device_blocked','device_limit_reached'].includes(alertType))return skip('NOT_CRITICAL_SECURITY_EVENT')
    const at=iso(now()), scope=`security_${hash(`${adminId}:${alertType}:${validId(deviceId)?deviceId:'unknown'}`)}`
    return deliver({scope,kind:'SECURITY',key:hash(`${scope}:${at}`),at,text:['⚠️ <b>Shadow Admin security alert</b>',alertType==='new_device_blocked'?'New device blocked by device limit.':'Admin device limit reached.',`Time: ${at}`,'Review Admin Device Access. No automatic changes made.'].join('\n')})
  }
  return {infrastructure,login,security}
}

const alerts=createImportantAlerts({
  async claim(event){
    const {supabase}=await import('../../config/supabase.js')
    const {data,error}=await supabase.rpc('shadow_claim_infrastructure_alert',{p_scope:event.scope,p_kind:event.kind,p_key:event.key,p_observed:event.at}).abortSignal(AbortSignal.timeout(5000))
    if(error||typeof data!=='boolean')throw new Error('ALERT_CLAIM_FAILED')
    return data
  },
  async send(text,options){const {sendTelegramMessage}=await import('../telegram.service.js');return sendTelegramMessage(text,options)},
  log(code){console.warn(code)},
})
export const notifyInfrastructureImportantAlert=report=>alerts.infrastructure(report).catch(()=>({sent:false,code:'ALERT_FAILED'}))
export const notifyAdminLoginImportantAlert=event=>alerts.login(event).catch(()=>({sent:false,code:'ALERT_FAILED'}))
export const notifyAdminSecurityImportantAlert=event=>alerts.security(event).catch(()=>({sent:false,code:'ALERT_FAILED'}))

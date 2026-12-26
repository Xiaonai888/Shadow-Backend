import { nextRecoveryCheckpoint, recoverablePromotionSlots } from './recoveryClock.service.js'
import { prepareUpdateEvents } from './storySource.service.js'
import { createPromotionSchedulerDiagnostics } from './schedulerDiagnostics.service.js'

const IDLE = 10 * 60000
const MIN = 1000
const SLOT_RETRY = 15 * 60000
const RECOVERY_CONTINUE = 5000
const PREPARE_RETRY = 60000
const EMPTY_EDIT_TTL = 180000
const SETTINGS_CACHE_MS = 60000
const EMPTY_RUNTIME_DUE_TTL_MS = 30000
const DAY = 86400000
const safe = value => String(value?.message || value || 'UNKNOWN').replace(/\b\d+:[A-Za-z0-9_-]{10,}\b/g,'[redacted]').slice(0,300)
const dateMs = value => { const n = Date.parse(value || ''); return Number.isFinite(n) ? n : Infinity }
export function nextPromotionSlot(schedule, now = Date.now()) {
  const local = new Date(now + 7 * 3600000)
  const midnight = Math.floor(local.getTime() / DAY) * DAY - 7 * 3600000
  let next = Infinity
  for (let d = 0; d <= 7; d++) {
    const weekday = (local.getUTCDay() + d) % 7
    for (const slot of Array.isArray(schedule) ? schedule : []) {
      if (slot?.day !== weekday || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.time) || !['completed','short','trending','author'].includes(slot.kind)) continue
      const [h,m] = slot.time.split(':').map(Number)
      const due = midnight + d * DAY + (h * 60 + m) * 60000
      if (due > now) next = Math.min(next, due)
    }
  }
  return next
}
export function createPromotionScheduler({queue,source,candidates,worker,recovery,enabled=()=>false,token=()=>'',onError=()=>{},clock=Date.now,prepare=prepareUpdateEvents,monitor=null,v2=null}) {
  if (![queue,source,candidates,worker,recovery].every(Boolean)) throw new TypeError('Missing scheduler dependencies')
  let running=false,started=false,timer=null,timerDue=Infinity,wakePending=false,failures=0
  const diagnostics=createPromotionSchedulerDiagnostics({clock})
  const count=diagnostics.count
  let tickReason='idle'
  // Reuse only a confirmed, entirely empty V2 due snapshot. This does not
  // suppress reads for pending work, leases, holds or known future deadlines.
  // Mutating stages and explicit wakes invalidate it immediately.
  const emptyDueChecks=new Map()
  const invalidateDue=(language,reason)=>{
    if(emptyDueChecks.delete(language))count(language,'v2.due.invalidate_'+reason)
  }
  const clearDues=reason=>{
    if(emptyDueChecks.size)count('all','v2.due.clear_'+reason)
    emptyDueChecks.clear()
  }
  const isEmptyV2Due=value=>value&&typeof value==='object'&&!Array.isArray(value)&&
    ['event_due_at','queue_due_at','priority_until','update_waiting','update_ready','scheduled_ready'].every(key=>Object.hasOwn(value,key))&&
    value.event_due_at===null&&value.queue_due_at===null&&value.priority_until===null&&
    value.update_waiting===false&&value.update_ready===false&&value.scheduled_ready===false
  const readDue=async(service,language,version,reason,settings=null)=>{
    const eligible=version==='v2'&&reason==='slot_recovery'&&settings?.enabled===true
    if(eligible){
      const cached=emptyDueChecks.get(language)
      if(cached?.enabledAt===settings.enabled_at&&cached.channelId===settings.channel_id&&cached.until>clock()){
        count(language,'v2.due.empty_cache_hit')
        return {...cached.value}
      }
    }
    count(language,version+'.due.calls')
    count(language,version+'.due.after_'+reason)
    try {
      const result=await service.due(language)
      diagnostics.due(language,version,result)
      if(eligible){
        if(isEmptyV2Due(result)){
          emptyDueChecks.set(language,{enabledAt:settings.enabled_at,channelId:settings.channel_id,until:clock()+EMPTY_RUNTIME_DUE_TTL_MS,value:{...result}})
        }else invalidateDue(language,'nonempty')
      }
      return result
    }catch(error){invalidateDue(language,'error');diagnostics.due(language,version,null,true);throw error}
  }
  const readEditDue=async language=>{
    count(language,'edit_due.calls')
    try { const result=await v2.updateQueue.nextEditDue(language);diagnostics.edit(language,result);return result }
    catch(error){diagnostics.edit(language,null,true);throw error}
  }
  const attemptedSlots=new Map()
  const completionChecks=new Map()
  const alertChecks=new Map()
  // A due event that failed or made no progress must not trigger a 5s retry loop.
  const prepareRetries=new Map()
  // Cache only successful empty edit lookups, scoped to language and settings.
  const emptyEditChecks=new Map()
  const invalidateEdit=(language,reason)=>{
    if(emptyEditChecks.delete(language))count(language,'edit_due.invalidate_'+reason)
  }
  const clearEdits=reason=>{
    if(emptyEditChecks.size)count('all','edit_due.clear_'+reason)
    emptyEditChecks.clear()
  }
  // Settings rarely change; avoid a Supabase read for every short recovery tick.
  let settingsCache=null,settingsCacheUntil=0
  const invalidateSettingsCache=()=>{count('all','settings.invalidate');settingsCache=null;settingsCacheUntil=0}
  const loadSettings=async()=>{
    if(settingsCache!==null&&clock()<settingsCacheUntil){count('all','settings.cache_hit');return settingsCache}
    count('all','settings.cache_miss')
    count('all','settings.calls')
    let fresh
    try { fresh=await queue.settings() } catch(error){count('all','settings.error');throw error}
    if(!Array.isArray(fresh)){count('all','settings.invalid');throw new TypeError('Invalid promotion settings response')}
    settingsCache=fresh
    settingsCacheUntil=clock()+SETTINGS_CACHE_MS
    return fresh
  }
  const report = (error,language=null) => { try { onError({code:'TELEGRAM_PROMOTION_SCHEDULER_FAILED',language,message:safe(error)}) } catch {} }
  const canSend = settings => settings?.enabled && settings.channel_id && /^\d+:[A-Za-z0-9_-]+$/.test(String(token(settings.language)||'').trim())
  function nextAlertCheckpoint(now){
    const midnight=Math.floor((now+7*3600000)/DAY)*DAY-7*3600000
    return [11,18,21,35].map(h=>midnight+h*3600000+15*60000).find(t=>t>now)
  }
  function activeAlertWindow(now){
    const midnight=Math.floor((now+7*3600000)/DAY)*DAY-7*3600000
    return [11,18,21].some(h=>now>=midnight+h*3600000+15*60000&&now<midnight+(h+3)*3600000)
  }
  async function reliableTick(settings){
    const language=settings.language
    const modernRecovery=v2.recovery||recovery
    let next=clock()+IDLE,problem=null,due=null,restored=null,attemptedSend=false,attemptedEdit=false
    let reason='idle'
    const later=(t,why)=>{if(Number.isFinite(t)){if(t<next)reason=why;next=Math.min(next,t)}}
    const stage=async(name,fn)=>{
      count(language,'stage.'+name.toLowerCase()+'.calls')
      try{const value=await fn();diagnostics.outcome(language,name.toLowerCase(),value);return value}catch(error){
        count(language,'stage.'+name.toLowerCase()+'.error')
        problem=problem||error
        report(`${name}: ${safe(error)}`,language)
        later(clock()+60000,'stage_error')
        return null
      }
    }
    const refresh=async(after)=>{due=await stage('RUNTIME_DUE',()=>readDue(modernRecovery,language,v2.recovery?'v2':'v1',after,settings))}
    const send=async()=>{
      attemptedSend=true
      invalidateDue(language,'send')
      invalidateEdit(language,'send')
      const result=await stage('QUEUE_SEND',()=>v2.worker.run(settings))
      if(!result||result.state==='idle'||result.state==='disabled')later(clock()+60000,'send_idle_retry')
      // No claim means no queue mutation. Retry on the existing bounded schedule.
      // Errors/unknown outcomes still require a fresh due read.
      if(!result||!['idle','disabled'].includes(result.state))await refresh('send')
      else count(language,'v2.due.noop_send_skipped')
    }
    const slot=await stage('SLOT_RECOVERY',()=>v2.reliability.run(settings))
    if(slot){if(slot.state!=='idle'){invalidateDue(language,'slot_recovery');invalidateEdit(language,'slot_recovery')}later(slot.nextAt,'slot_recovery');if(slot.state==='error'||slot.state==='claim_lost')problem=problem||new Error(`Slot recovery ${slot.state}`)}
    else {invalidateDue(language,'slot_recovery_error');later(clock()+60000,'slot_recovery_error')}
    await refresh('slot_recovery')
    if(due?.scheduled_ready&&dateMs(due.queue_due_at)<=clock())await send()
    restored=await stage('UPDATE_RECOVERY',()=>modernRecovery.step(settings,clock()))
    if(restored?.more||restored?.added>0){invalidateDue(language,'update_recovery');invalidateEdit(language,'update_recovery')}
    if(restored?.more)later(clock()+RECOVERY_CONTINUE,'recovery_more')
    if(restored?.added>0||(restored?.more&&restored?.added!==0))await refresh('update_recovery')
    const eventDueAt=dateMs(due?.event_due_at)
    const matchesRetry=(retry,eventAt)=>retry&&retry.enabledAt===settings.enabled_at&&retry.channelId===settings.channel_id&&retry.eventAt===eventAt
    let retry=prepareRetries.get(language)
    if(!matchesRetry(retry,eventDueAt)){
      prepareRetries.delete(language)
      retry=null
    }
    if(due&&eventDueAt<=clock()){
      if(retry&&retry.nextAt>clock()){
        count(language,'prepare.cooldown_hit')
        // Other languages, slot recovery and explicit wakes can run during this cooldown.
        // Preserve a failed stage's health status without suppressing independent queue sends.
        if(retry.problem)problem=problem||retry.problem
      }else{
        invalidateDue(language,'prepare')
        invalidateEdit(language,'prepare')
        let prepareProblem=null
        const outcome=await stage('UPDATE_PREPARE',async()=>{
          try{return await v2.prepare({source,queue,settings,now:clock(),onError})}
          catch(error){prepareProblem=error;throw error}
        })
        const noProgress=outcome&&Number.isInteger(outcome.queued)&&Number.isInteger(outcome.skipped)&&outcome.queued===0&&outcome.skipped===0
        if(outcome==null||noProgress){
          if(!prepareProblem&&outcome?.retry>0)prepareProblem=new Error('UPDATE_PREPARE_RETRY_PENDING')
          if(prepareProblem)problem=problem||prepareProblem
          retry={enabledAt:settings.enabled_at,channelId:settings.channel_id,eventAt:eventDueAt,nextAt:clock()+PREPARE_RETRY,problem:prepareProblem?new Error('UPDATE_PREPARE_RETRY_PENDING'):null}
          prepareRetries.set(language,retry)
        }else{
          prepareRetries.delete(language)
          retry=null
        }
        // A successful zero-work scan did not change the queue or event state.
        // Failed, retried or productive scans always refresh as before.
        if(outcome?.queued===0&&outcome?.skipped===0&&outcome?.retry===0){
          count(language,'v2.due.noop_prepare_skipped')
        }else await refresh('prepare')
      }
    }
    if(!attemptedSend&&due&&dateMs(due.queue_due_at)<=clock())await send()
    const current=clock()
    if(v2.completion&&(completionChecks.get(language)||0)<=current){
      const completion=await stage('COMPLETION',()=>v2.completion.run(settings))
      const nextCheck=clock()+(completion?(completion.queued>=3?60000:IDLE):60000)
      completionChecks.set(language,nextCheck)
      if(completion?.queued>0){invalidateDue(language,'completion');invalidateEdit(language,'completion');await refresh('completion')}
    }
    if(v2.completion)later(completionChecks.get(language),'completion_check')
    if(!attemptedSend&&due&&!due.update_waiting&&!restored?.more&&dateMs(due.event_due_at)>clock()&&(!due.priority_until||dateMs(due.priority_until)<=clock())&&dateMs(due.queue_due_at)>clock()){
      const cached=emptyEditChecks.get(language)
      if(cached?.enabledAt===settings.enabled_at&&cached?.channelId===settings.channel_id&&cached.until>clock()){
        count(language,'edit_due.cache_hit')
        later(cached.until,'edit_cache_expiry')
      }else{
        invalidateEdit(language,'expired_or_changed')
        // Wrap the result so a successful SQL NULL cannot be confused with a failed stage.
        count(language,'edit_due.cache_miss')
        const lookup=await stage('EDIT_DUE',async()=>({value:await readEditDue(language)}))
        if(lookup?.value===null){
          emptyEditChecks.set(language,{enabledAt:settings.enabled_at,channelId:settings.channel_id,until:clock()+EMPTY_EDIT_TTL})
        }else if(lookup){
          const editAt=dateMs(lookup.value)
          if(editAt<=clock()){
            attemptedEdit=true
            invalidateDue(language,'edit_send')
            const editResult=await stage('EDIT_SEND',()=>v2.editWorker.run(settings))
            later(clock()+60000,'edit_send_retry')
            if(!editResult||!['idle','disabled'].includes(editResult.state))await refresh('edit_send')
            else count(language,'v2.due.noop_edit_skipped')
          }else later(editAt,'edit_due')
        }
      }
    }
    const alertAt=alertChecks.get(language)
    if(v2.slotAlert&&(!alertAt||alertAt.enabledAt!==settings.enabled_at||alertAt.nextAt<=clock())){
      const began=clock()
      const alert=await stage('SLOT_ALERT',()=>v2.slotAlert.pulse(language))
      const at=clock(),checkpoint=nextAlertCheckpoint(began)
      const nextAt=checkpoint<=at?at+MIN:(!alert||alert.state==='error')&&activeAlertWindow(at)?Math.min(at+60000,checkpoint):checkpoint
      alertChecks.set(language,{enabledAt:settings.enabled_at,nextAt})
    }
    if(v2.slotAlert)later(alertChecks.get(language)?.nextAt,'slot_alert')
    if(due){
      const end=clock(),eventDue=dateMs(due.event_due_at),sendDue=dateMs(due.queue_due_at)
      const pendingRetry=prepareRetries.get(language)
      if(eventDue<=end&&matchesRetry(pendingRetry,eventDue)&&pendingRetry.nextAt>end){
        later(pendingRetry.nextAt,'prepare_retry')
      }else{
        later(eventDue<=end?end+RECOVERY_CONTINUE:eventDue,eventDue<=end?'event_overdue':'event_due')
      }
      later(sendDue<=end?end+(attemptedSend||attemptedEdit?60000:RECOVERY_CONTINUE):sendDue,sendDue<=end?(attemptedSend||attemptedEdit?'queue_after_attempt':'queue_overdue'):'queue_due')
      if(dateMs(due.priority_until)>end)later(dateMs(due.priority_until),'priority_until')
    }
    later(v2.nextSlot(clock()),'next_slot')
    later(nextRecoveryCheckpoint(clock()),'recovery_checkpoint')
    diagnostics.delay(language,reason,next-clock())
    return {next,problem,reason}
  }
  async function tick() {
    count('all','tick.calls')
    tickReason='idle'
    if (!enabled()) {count('all','tick.disabled');return IDLE}
    const now=clock()
    let next=now+IDLE
    const choose=(at,why,language)=>{
      if(at<next)tickReason=language==='km'||language==='en'?language+'_'+why:why
      next=Math.min(next,at)
    }
    let errorCount=0
    for (const [key,entry] of attemptedSlots) if (entry.expiresAt<=now) attemptedSlots.delete(key)
    const settingsList=(await loadSettings()).filter(settings=>settings?.enabled)
    if(!settingsList.length)count('all','settings.no_enabled_language')
    const heartbeat=async(language,ok,error=null)=>{
      try { await monitor?.heartbeat(language,ok,error) } catch(error) { report(error,language) }
    }
    for (const settings of settingsList) {
      count(settings.language,'language.cycle')
      if (!canSend(settings)) {
        count(settings.language,'language.unconfigured')
        await heartbeat(settings.language,false,'Missing channel or bot token')
        continue
      }
      try {
        const modern=Boolean(v2?.supports(settings.language))
        if(modern&&v2.reliability){
          const cycle=await reliableTick(settings)
          choose(cycle.next,cycle.reason,settings.language)
          const destinations=await v2.destinations?.run(settings,clock())
          if(destinations)choose(destinations.next,'destinations',settings.language)
          const problem=cycle.problem||destinations?.problem||null
          await heartbeat(settings.language,!problem,problem)
          continue
        }
        const restored=await recovery.step(settings,clock())
        diagnostics.outcome(settings.language,'update_recovery',restored)
        if (restored.more) choose(clock()+RECOVERY_CONTINUE,'recovery_more',settings.language)
        let due=await readDue(recovery,settings.language,'v1','initial')
        if (dateMs(due.event_due_at)<=clock()) {
          const outcome=await (modern?v2.prepare:prepare)({source,queue,settings,now:clock(),onError})
          diagnostics.outcome(settings.language,'update_prepare',outcome)
          due=await readDue(recovery,settings.language,'v1','prepare')
        }
        const current=clock()
        const pendingEvent=dateMs(due.event_due_at)<=current
        const blocked=Boolean(due.update_waiting || pendingEvent || restored.more)
        let editDue=Infinity
        let edited=false
        if (modern && !blocked) {
          editDue=dateMs(await readEditDue(settings.language))
          if (editDue<=current) {
            const outcome=await v2.editWorker.run(settings)
            edited=outcome.state!=='idle' && outcome.state!=='disabled'
            if (edited) {
              diagnostics.outcome(settings.language,'edit_send',outcome)
              due=await readDue(recovery,settings.language,'v1','edit_send')
              editDue=dateMs(await readEditDue(settings.language))
            } else {
              editDue=current+60000
            }
          }
          choose(editDue,'edit_due',settings.language)
        }
        if (!blocked && !edited) {
          if (modern && v2.completion && (completionChecks.get(settings.language)||0)<=current) {
            const completion=await v2.completion.run(settings)
            const nextCheck=current+(completion.queued>=3?60000:IDLE)
            completionChecks.set(settings.language,nextCheck)
            choose(nextCheck,'completion_check',settings.language)
            diagnostics.outcome(settings.language,'completion',completion)
            if(completion.queued>0)due=await readDue(recovery,settings.language,'v1','completion')
          }
          let attempted=false
          const slots=modern?v2.slots(current,settings.enabled_at ?? null):recoverablePromotionSlots(settings.schedule,current,settings.enabled_at ?? null)
          for (const slot of slots) {
            const key=`${settings.language}:${slot.slotKey}`
            const prior=attemptedSlots.get(key)
            if (prior?.retryAt>current) { choose(prior.retryAt,'slot_retry',settings.language); continue }
            attempted=true
            const id=await (modern?v2.optional:candidates).enqueue({queue,settings,slot,now:current})
            const retryAt=id?slot.expiresAt:Math.min(slot.expiresAt,current+SLOT_RETRY)
            attemptedSlots.set(key,{expiresAt:slot.expiresAt,retryAt})
            choose(retryAt,'slot_retry',settings.language)
          }
          if (attempted) due=await readDue(recovery,settings.language,'v1','slot_enqueue')
        }
        const queueDue=dateMs(due.queue_due_at)
        if (!edited && queueDue<=clock() && (!(pendingEvent || restored.more) || due.update_ready)) {
          const result=await (v2?.worker || worker).run(settings)
          diagnostics.outcome(settings.language,'queue_send',result)
          if(!result||!['idle','disabled'].includes(result.state))due=await readDue(recovery,settings.language,'v1','send')
          else count(settings.language,'v1.due.noop_send_skipped')
        }
        const end=clock()
        const eventDue=dateMs(due.event_due_at)
        const sendDue=dateMs(due.queue_due_at)
        if (eventDue<=end) choose(end+RECOVERY_CONTINUE,'event_overdue',settings.language)
        else choose(eventDue,'event_due',settings.language)
        if (sendDue>end) choose(sendDue,'queue_due',settings.language)
        else if (!pendingEvent && !restored.more || due.update_ready) choose(end+RECOVERY_CONTINUE,'queue_overdue',settings.language)
        if(modern && v2.completion && !blocked && !edited)choose(completionChecks.get(settings.language)||end+IDLE,'completion_check',settings.language)
        choose(modern?v2.nextSlot(end):nextPromotionSlot(settings.schedule,end),'next_slot',settings.language)
        choose(nextRecoveryCheckpoint(end),'recovery_checkpoint',settings.language)
                const destinations=modern?await v2.destinations?.run(settings,clock()):null
        if(destinations)choose(destinations.next,'destinations',settings.language)
        await heartbeat(settings.language,!destinations?.problem,destinations?.problem||null)
      } catch(error) { count(settings.language,'language.error');errorCount++; report(error,settings.language); await heartbeat(settings.language,false,error) }
    }
    if (errorCount) throw new Error(`${errorCount} promotion language cycle(s) failed`)
    const delay=Math.max(MIN,Math.min(IDLE,next-clock()))
    diagnostics.delay('all',tickReason,delay)
    return delay
  }
  function schedule(delay,trigger) {
    if (!started || !enabled()) return
    const due=clock()+Math.max(MIN,delay)
    if (timer && timerDue<=due) {count('all','schedule.kept_earlier');return}
    if (timer) {count('all','schedule.replaced');clearTimeout(timer)}
    timerDue=due
    const actualDelay=Math.max(MIN,due-clock())
    timer=setTimeout(()=>{timer=null;timerDue=Infinity;void run(trigger)},actualDelay)
    count('all','schedule.'+trigger)
    diagnostics.delay('all',trigger,actualDelay,'timer')
    timer.unref?.()
  }
  async function run(trigger) {
    if (!started || !enabled()) return
    count('all','run.'+trigger)
    if (running) { count('all','run.already_running');wakePending=true; return }
    running=true
    let delay=IDLE
    try { delay=await tick(); failures=0 }
    catch(error) { count('all','tick.error');failures=Math.min(6,failures+1); delay=Math.min(30*60000,60000*2**(failures-1)); report(error) }
    finally { running=false; const immediate=wakePending && failures===0; if(wakePending){clearDues('pending_wake');clearEdits('pending_wake')} wakePending=false; schedule(immediate?MIN:delay,immediate?'pending_wake':failures?'error_backoff':'cycle') }
  }
  return {
    tick,
    start(){if(started || !enabled()) return false; started=true;count('all','start');schedule(MIN,'start');return true},
    wake(){if(!started || !enabled()) return false;count('all','wake');invalidateSettingsCache();clearDues('wake');clearEdits('wake');if(running) {count('all','wake.while_running');wakePending=true}else schedule(failures?60000:MIN,'wake');return true},
    stop(){count('all','stop');started=false;wakePending=false;invalidateSettingsCache();clearDues('stop');clearEdits('stop');if(timer)clearTimeout(timer);timer=null;timerDue=Infinity},
  }
}

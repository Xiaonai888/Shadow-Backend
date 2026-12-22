import { nextRecoveryCheckpoint, recoverablePromotionSlots } from './recoveryClock.service.js'
import { prepareUpdateEvents } from './storySource.service.js'

const IDLE = 10 * 60000
const MIN = 1000
const SLOT_RETRY = 15 * 60000
const RECOVERY_CONTINUE = 5000
const PREPARE_RETRY = 60000
const EMPTY_EDIT_TTL = 60000
const SETTINGS_CACHE_MS = 60000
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
  const attemptedSlots=new Map()
  const completionChecks=new Map()
  const alertChecks=new Map()
  // A due event that failed or made no progress must not trigger a 5s retry loop.
  const prepareRetries=new Map()
  // Cache only successful empty edit lookups, scoped to language and settings.
  const emptyEditChecks=new Map()
  // Settings rarely change; avoid a Supabase read for every short recovery tick.
  let settingsCache=null,settingsCacheUntil=0
  const invalidateSettingsCache=()=>{settingsCache=null;settingsCacheUntil=0}
  const loadSettings=async()=>{
    if(settingsCache!==null&&clock()<settingsCacheUntil)return settingsCache
    const fresh=await queue.settings()
    if(!Array.isArray(fresh))throw new TypeError('Invalid promotion settings response')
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
    const later=t=>{if(Number.isFinite(t))next=Math.min(next,t)}
    const stage=async(name,fn)=>{
      try{return await fn()}catch(error){
        problem=problem||error
        report(`${name}: ${safe(error)}`,language)
        later(clock()+60000)
        return null
      }
    }
    const refresh=async()=>{due=await stage('RUNTIME_DUE',()=>modernRecovery.due(language))}
    const send=async()=>{
      attemptedSend=true
      emptyEditChecks.delete(language)
      const result=await stage('QUEUE_SEND',()=>v2.worker.run(settings))
      if(!result||result.state==='idle'||result.state==='disabled')later(clock()+60000)
      await refresh()
    }
    const slot=await stage('SLOT_RECOVERY',()=>v2.reliability.run(settings))
    if(slot){if(slot.state!=='idle')emptyEditChecks.delete(language);later(slot.nextAt);if(slot.state==='error'||slot.state==='claim_lost')problem=problem||new Error(`Slot recovery ${slot.state}`)}
    else later(clock()+60000)
    await refresh()
    if(due?.scheduled_ready&&dateMs(due.queue_due_at)<=clock())await send()
    restored=await stage('UPDATE_RECOVERY',()=>modernRecovery.step(settings,clock()))
    if(restored?.more||restored?.added>0)emptyEditChecks.delete(language)
    if(restored?.more)later(clock()+RECOVERY_CONTINUE)
    if(!due||restored?.added>0||restored?.more)await refresh()
    const eventDueAt=dateMs(due?.event_due_at)
    const matchesRetry=(retry,eventAt)=>retry&&retry.enabledAt===settings.enabled_at&&retry.channelId===settings.channel_id&&retry.eventAt===eventAt
    let retry=prepareRetries.get(language)
    if(!matchesRetry(retry,eventDueAt)){
      prepareRetries.delete(language)
      retry=null
    }
    if(due&&eventDueAt<=clock()){
      if(retry&&retry.nextAt>clock()){
        // Other languages, slot recovery and explicit wakes can run during this cooldown.
        // Preserve a failed stage's health status without suppressing independent queue sends.
        if(retry.problem)problem=problem||retry.problem
      }else{
        emptyEditChecks.delete(language)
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
        await refresh()
      }
    }
    if(!attemptedSend&&due&&dateMs(due.queue_due_at)<=clock())await send()
    const current=clock()
    if(v2.completion&&(completionChecks.get(language)||0)<=current){
      const completion=await stage('COMPLETION',()=>v2.completion.run(settings))
      const nextCheck=clock()+(completion?(completion.queued>=3?60000:IDLE):60000)
      completionChecks.set(language,nextCheck)
      if(completion?.queued>0){emptyEditChecks.delete(language);await refresh()}
    }
    if(v2.completion)later(completionChecks.get(language))
    if(!attemptedSend&&due&&!due.update_waiting&&!restored?.more&&dateMs(due.event_due_at)>clock()&&(!due.priority_until||dateMs(due.priority_until)<=clock())&&dateMs(due.queue_due_at)>clock()){
      const cached=emptyEditChecks.get(language)
      if(cached?.enabledAt===settings.enabled_at&&cached?.channelId===settings.channel_id&&cached.until>clock()){
        later(cached.until)
      }else{
        emptyEditChecks.delete(language)
        // Wrap the result so a successful SQL NULL cannot be confused with a failed stage.
        const lookup=await stage('EDIT_DUE',async()=>({value:await v2.updateQueue.nextEditDue(language)}))
        if(lookup?.value===null){
          emptyEditChecks.set(language,{enabledAt:settings.enabled_at,channelId:settings.channel_id,until:clock()+EMPTY_EDIT_TTL})
        }else if(lookup){
          const editAt=dateMs(lookup.value)
          if(editAt<=clock()){
            attemptedEdit=true
            await stage('EDIT_SEND',()=>v2.editWorker.run(settings))
            later(clock()+60000)
            await refresh()
          }else later(editAt)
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
    if(v2.slotAlert)later(alertChecks.get(language)?.nextAt)
    if(due){
      const end=clock(),eventDue=dateMs(due.event_due_at),sendDue=dateMs(due.queue_due_at)
      const pendingRetry=prepareRetries.get(language)
      if(eventDue<=end&&matchesRetry(pendingRetry,eventDue)&&pendingRetry.nextAt>end){
        later(pendingRetry.nextAt)
      }else{
        later(eventDue<=end?end+RECOVERY_CONTINUE:eventDue)
      }
      later(sendDue<=end?end+(attemptedSend||attemptedEdit?60000:RECOVERY_CONTINUE):sendDue)
      if(dateMs(due.priority_until)>end)later(dateMs(due.priority_until))
    }
    later(v2.nextSlot(clock()))
    later(nextRecoveryCheckpoint(clock()))
    return {next,problem}
  }
  async function tick() {
    if (!enabled()) return IDLE
    const now=clock()
    let next=now+IDLE
    let errorCount=0
    for (const [key,entry] of attemptedSlots) if (entry.expiresAt<=now) attemptedSlots.delete(key)
    const settingsList=(await loadSettings()).filter(settings=>settings?.enabled)
    const heartbeat=async(language,ok,error=null)=>{
      try { await monitor?.heartbeat(language,ok,error) } catch(error) { report(error,language) }
    }
    for (const settings of settingsList) {
      if (!canSend(settings)) {
        await heartbeat(settings.language,false,'Missing channel or bot token')
        continue
      }
      try {
        const modern=Boolean(v2?.supports(settings.language))
        if(modern&&v2.reliability){
          const cycle=await reliableTick(settings)
          next=Math.min(next,cycle.next)
          const destinations=await v2.destinations?.run(settings,clock())
          if(destinations)next=Math.min(next,destinations.next)
          const problem=cycle.problem||destinations?.problem||null
          await heartbeat(settings.language,!problem,problem)
          continue
        }
        const restored=await recovery.step(settings,clock())
        if (restored.more) next=Math.min(next,clock()+RECOVERY_CONTINUE)
        let due=await recovery.due(settings.language)
        if (dateMs(due.event_due_at)<=clock()) {
          await (modern?v2.prepare:prepare)({source,queue,settings,now:clock(),onError})
          due=await recovery.due(settings.language)
        }
        const current=clock()
        const pendingEvent=dateMs(due.event_due_at)<=current
        const blocked=Boolean(due.update_waiting || pendingEvent || restored.more)
        let editDue=Infinity
        let edited=false
        if (modern && !blocked) {
          editDue=dateMs(await v2.updateQueue.nextEditDue(settings.language))
          if (editDue<=current) {
            const outcome=await v2.editWorker.run(settings)
            edited=outcome.state!=='idle' && outcome.state!=='disabled'
            if (edited) {
              due=await recovery.due(settings.language)
              editDue=dateMs(await v2.updateQueue.nextEditDue(settings.language))
            } else {
              editDue=current+60000
            }
          }
          next=Math.min(next,editDue)
        }
        if (!blocked && !edited) {
          if (modern && v2.completion && (completionChecks.get(settings.language)||0)<=current) {
            const completion=await v2.completion.run(settings)
            const nextCheck=current+(completion.queued>=3?60000:IDLE)
            completionChecks.set(settings.language,nextCheck)
            next=Math.min(next,nextCheck)
            if(completion.queued>0)due=await recovery.due(settings.language)
          }
          let attempted=false
          const slots=modern?v2.slots(current,settings.enabled_at ?? null):recoverablePromotionSlots(settings.schedule,current,settings.enabled_at ?? null)
          for (const slot of slots) {
            const key=`${settings.language}:${slot.slotKey}`
            const prior=attemptedSlots.get(key)
            if (prior?.retryAt>current) { next=Math.min(next,prior.retryAt); continue }
            attempted=true
            const id=await (modern?v2.optional:candidates).enqueue({queue,settings,slot,now:current})
            const retryAt=id?slot.expiresAt:Math.min(slot.expiresAt,current+SLOT_RETRY)
            attemptedSlots.set(key,{expiresAt:slot.expiresAt,retryAt})
            next=Math.min(next,retryAt)
          }
          if (attempted) due=await recovery.due(settings.language)
        }
        const queueDue=dateMs(due.queue_due_at)
        if (!edited && queueDue<=clock() && (!(pendingEvent || restored.more) || due.update_ready)) {
          await (v2?.worker || worker).run(settings)
          due=await recovery.due(settings.language)
        }
        const end=clock()
        const eventDue=dateMs(due.event_due_at)
        const sendDue=dateMs(due.queue_due_at)
        if (eventDue<=end) next=Math.min(next,end+RECOVERY_CONTINUE)
        else next=Math.min(next,eventDue)
        if (sendDue>end) next=Math.min(next,sendDue)
        else if (!pendingEvent && !restored.more || due.update_ready) next=Math.min(next,end+RECOVERY_CONTINUE)
        if(modern && v2.completion && !blocked && !edited)next=Math.min(next,completionChecks.get(settings.language)||end+IDLE)
        next=Math.min(next,modern?v2.nextSlot(end):nextPromotionSlot(settings.schedule,end),nextRecoveryCheckpoint(end))
                const destinations=modern?await v2.destinations?.run(settings,clock()):null
        if(destinations)next=Math.min(next,destinations.next)
        await heartbeat(settings.language,!destinations?.problem,destinations?.problem||null)
      } catch(error) { errorCount++; report(error,settings.language); await heartbeat(settings.language,false,error) }
    }
    if (errorCount) throw new Error(`${errorCount} promotion language cycle(s) failed`)
    return Math.max(MIN,Math.min(IDLE,next-clock()))
  }
  function schedule(delay) {
    if (!started || !enabled()) return
    const due=clock()+Math.max(MIN,delay)
    if (timer && timerDue<=due) return
    if (timer) clearTimeout(timer)
    timerDue=due
    timer=setTimeout(()=>{timer=null;timerDue=Infinity;void run()},Math.max(MIN,due-clock()))
    timer.unref?.()
  }
  async function run() {
    if (!started || !enabled()) return
    if (running) { wakePending=true; return }
    running=true
    let delay=IDLE
    try { delay=await tick(); failures=0 }
    catch(error) { failures=Math.min(6,failures+1); delay=Math.min(30*60000,60000*2**(failures-1)); report(error) }
    finally { running=false; const immediate=wakePending && failures===0; if(wakePending)emptyEditChecks.clear(); wakePending=false; schedule(immediate?MIN:delay) }
  }
  return {
    tick,
    start(){if(started || !enabled()) return false; started=true;schedule(MIN);return true},
    wake(){if(!started || !enabled()) return false;invalidateSettingsCache();emptyEditChecks.clear();if(running) wakePending=true;else schedule(failures?60000:MIN);return true},
    stop(){started=false;wakePending=false;invalidateSettingsCache();emptyEditChecks.clear();if(timer)clearTimeout(timer);timer=null;timerDue=Infinity},
  }
}

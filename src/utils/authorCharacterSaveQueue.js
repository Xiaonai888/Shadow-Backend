import { getAuthToken } from '../config/api'
import { getReaderSessionIdentity, isActiveReaderSession } from './readerActiveAccount'
import { subscribeReaderAccountChanges } from './readerAccountSessionManager'
import { CHARACTER_FIELDS, CHARACTER_POLICY } from './authorCharacterRules'
import { consentFields } from './authorCharacterSeoConsent.mjs'
import { profileRelationshipDraftFields } from './authorCharacterProfileRelationships.mjs'
import { uploadCharacterImage } from './authorCharacterMedia'
import { requestUploadStoragePersistence } from './uploadQueueDB'
import { saveAuthorCharacter } from '../services/authorCharacter.service'
import { characterSaveFailure, characterQueueReport } from './characterSaveDiagnostics.mjs'

// Character save is a transaction spanning several image uploads and the existing
// character API. Keep a single durable snapshot, not separate unlinked media tasks.
// No image bytes are sent to the backend or Supabase. No JWT or signed URL is persisted.
const DB = 'shadow-character-save-v3'
const LEASE = 120000
const STALE = 20 * 60 * 60 * 1000 // staged media cleanup starts at 24 hours
const listeners = new Set()
let opening, runner, channel
const ownerOf = token => getReaderSessionIdentity(token)?.userId || ''
const activeOwner = token => {
  const owner = ownerOf(token)
  if (!owner || !isActiveReaderSession(token)) throw Object.assign(new Error('Session changed'), { code: 'CHARACTER_SESSION_CHANGED', status: 401 })
  return owner
}
const errorWith = (code, status = 0) => Object.assign(new Error(code), { code, status })
const abortError = () => new DOMException('Canceled', 'AbortError')
const ensureActive = (token, signal) => { if (signal?.aborted) throw abortError(); activeOwner(token) }
const online = () => navigator.onLine !== false
const codeOf = err => /^[A-Z][A-Z0-9_]{1,63}$/.test(String(err?.code || '')) ? err.code : ''
const statusOf = err => Number(err?.status || err?.statusCode || 0) || 0
const stableRef = value => typeof value === 'string' && /^https:\/\/[^\s?#]+$/.test(value) ? value : ''
const diagEnabled = () => { try { return import.meta.env?.DEV || localStorage.getItem('shadow_character_upload_debug') === '1' } catch { return false } }
function diag(photo, stage, state, err) {
  // Never log raw error objects: they can contain signed URLs or request data.
  if (!diagEnabled()) return
  const backend = /^[A-Z][A-Z0-9_]{1,63}$/.test(String(err?.stage || '')) ? err.stage : ''
  const report = [photo, stage, state, backend, codeOf(err), statusOf(err) ? `HTTP ${statusOf(err)}` : ''].filter(Boolean).join(' | ')
  console.info('[CharacterUpload:v3]', report)
}
function db() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(errorWith('CHARACTER_LOCAL_STORAGE_UNAVAILABLE')); return }
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => {
        const database = req.result
        const jobs = database.createObjectStore('jobs', { keyPath: 'id' })
        jobs.createIndex('owner', 'owner', { unique: false })
        database.createObjectStore('drafts', { keyPath: 'id' })
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(errorWith('CHARACTER_LOCAL_STORAGE_BLOCKED'))
      req.onsuccess = () => { const database = req.result; database.onversionchange = () => { database.close(); opening = null }; resolve(database) }
    }).catch(err => { opening = null; throw err })
  }
  return opening
}
async function tx(stores, mode, operation) {
  const database = await db()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode)
    let result, failure
    const set = value => { result = value }
    const fail = err => { failure = err; try { transaction.abort() } catch {} }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(failure || transaction.error || errorWith('CHARACTER_LOCAL_TRANSACTION_FAILED'))
    transaction.onerror = () => { /* onabort handles rejection */ }
    try { operation(transaction, set, fail) } catch (err) { fail(err) }
  })
}
function get(store, id) {
  return tx([store], 'readonly', (t, set) => { const r = t.objectStore(store).get(id); r.onsuccess = () => set(r.result || null) })
}
function all(owner) {
  return tx(['jobs'], 'readonly', (t, set) => { const r = t.objectStore('jobs').index('owner').getAll(owner); r.onsuccess = () => set(r.result || []) })
}
const draftId = (owner, target) => `${owner}:${target || 'new'}`
function cleanFields(value, target) {
  return { ...Object.fromEntries(Object.keys(CHARACTER_FIELDS).map(k => [k, String(value?.[k] ?? '')])), visibility: value?.visibility === 'public' ? 'public' : 'private', ...consentFields(value), ...profileRelationshipDraftFields(value,{sourceId:target}), ...(value?.related_story_id === null || typeof value?.related_story_id === 'string' ? { related_story_id: value.related_story_id } : {}) }
}
function cleanImage(item) {
  return { url: item?.file ? '' : stableRef(item?.url), file: item?.file || null, prepared: Boolean(item?.file && item.prepared), uploadedRef: '', uploadedAt: 0 }
}
function snapshot(value, profile, gallery, target) {
  return { fields: cleanFields(value,target), images: [cleanImage(profile), ...gallery.slice(0, CHARACTER_POLICY.galleryLimit).map(cleanImage)] }
}
export async function readCharacterDraft(token, target) {
  const owner = activeOwner(token)
  const record = await get('drafts', draftId(owner, target))
  activeOwner(token)
  return record?.owner === owner ? record : null
}
export async function writeCharacterDraft(token, target, value, profile, gallery) {
  const owner = activeOwner(token)
  const record = { id: draftId(owner, target), owner, ...snapshot(value, profile, gallery,target), updatedAt: Date.now() }
  await tx(['drafts'], 'readwrite', t => t.objectStore('drafts').put(record))
}
export async function discardCharacterDraft(token, target) {
  const owner = activeOwner(token)
  await tx(['drafts'], 'readwrite', t => t.objectStore('drafts').delete(draftId(owner, target)))
}
function makeJob(token, target, value, profile, gallery, id) {
  const owner = activeOwner(token)
  const job = { id: id || crypto.randomUUID(), owner, target: target || null, ...snapshot(value, profile, gallery,target), status: 'queued', retryAt: 0, attempts: 0, createdAt: Date.now(), leaseId: '', leaseUntil: 0, saveAttempted: false, refreshedMedia: false }
  if (!job.fields.name.trim() || (!job.images[0].file && !job.images[0].url)) throw errorWith('CHARACTER_INVALID_DRAFT', 400)
  return job
}
export function createCharacterSaveJob(token, target, value, profile, gallery, id) { return makeJob(token, target, value, profile, gallery, id) }
function notify(owner, type) {
  for (const fn of listeners) { try { fn({ owner, type }) } catch {} }
  try { channel?.postMessage({ owner, type }) } catch {}
}
function initChannel() {
  if (!channel && typeof BroadcastChannel === 'function') {
    try { channel = new BroadcastChannel('shadow-character-save-v3') } catch { return }
    channel.onmessage = e => { if (e.data?.owner && ['change','saved'].includes(e.data.type)) for (const fn of listeners) { try { fn(e.data) } catch {} } }
  }
}
export function subscribeCharacterJobs(fn) { initChannel(); listeners.add(fn); return () => listeners.delete(fn) }
export async function listCharacterJobs(token) {
  const owner = activeOwner(token)
  const jobs = await all(owner)
  activeOwner(token)
  const current = runner?.owner === owner ? runner : null
  return jobs.map(j => {
    const live = current?.currentJob?.id === j.id ? current.currentJob : null
    return { id: j.id, target: j.target, name: j.fields.name, status: j.status, retryAt: j.retryAt,
      canEdit: j.status === 'failed' && !j.saveAttempted, createdAt: j.createdAt,
      report: characterQueueReport(j, { online: online(), started: Boolean(current?.started), activeJob: Boolean(live),
        stage: live?.stage, photo: live?.photo, fault: current?.lastFault }) }
  }).sort((a,b) => b.createdAt-a.createdAt)
}
export async function enqueueCharacterJob(token, job) {
  const owner = activeOwner(token)
  if (owner !== job.owner) throw errorWith('CHARACTER_SESSION_CHANGED', 401)
  await tx(['jobs','drafts'], 'readwrite', (t, set, fail) => {
    const store = t.objectStore('jobs')
    const request = store.index('owner').getAll(owner)
    request.onsuccess = () => {
      if (!isActiveReaderSession(token)) { fail(errorWith('CHARACTER_SESSION_CHANGED',401)); return }
      const existing = request.result.find(j => j.id === job.id)
      if (existing) { set(existing.id); return }
      if (job.target && request.result.some(j => j.target === job.target)) { fail(errorWith('CHARACTER_SAVE_ALREADY_PENDING',409)); return }
      store.add(job)
      t.objectStore('drafts').delete(draftId(owner,job.target))
      set(job.id)
    }
  })
  notify(owner, 'change')
  void requestUploadStoragePersistence()
  // A committed local job must never be treated as a failed enqueue.
  try { startCharacterQueue(token) } catch (err) { diag('CHARACTER','QUEUE_START','FAIL',err) }
}
// Claim/renew atomically; prevents another tab from starting the same job while leased.
function claim(owner, leaseId) {
  return tx(['jobs'], 'readwrite', (t, set) => {
    const store = t.objectStore('jobs'), r = store.index('owner').getAll(owner)
    r.onsuccess = () => {
      const now = Date.now()
      const job = r.result.filter(j => j.status !== 'failed' && j.retryAt <= now && (!j.leaseId || j.leaseUntil <= now)).sort((a,b) => a.createdAt-b.createdAt)[0]
      if (!job) return
      job.leaseId = leaseId; job.leaseUntil = now+LEASE; job.status = 'saving'; job.attempts += 1
      store.put(job); set(job)
    }
  })
}
function fenced(job, leaseId, mode = 'write') {
  return tx(['jobs'], 'readwrite', (t, set) => {
    const store = t.objectStore('jobs'), r = store.get(job.id)
    r.onsuccess = () => {
      if (r.result?.leaseId !== leaseId || r.result?.owner !== job.owner) { set(false); return }
      if (mode === 'delete') store.delete(job.id)
      else if (mode === 'renew') store.put({...r.result, leaseUntil: Date.now()+LEASE})
      else store.put({...job, leaseUntil: job.leaseId ? Date.now()+LEASE : 0})
      set(true)
    }
  })
}
const stepNames = { 'prepare-image':'PREPARE_IMAGE', preparing:'UPLOAD_INIT', 'validate-destination':'VALIDATE_URL', uploading:'UPLOAD_PUT', finalizing:'UPLOAD_FINALIZE', 'verify-result':'VERIFY_RESULT' }
async function withSaveTimeout(job, token, signal, payload) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once:true })
  if (signal?.aborted) abort()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 60000)
  try {
    const result = await saveAuthorCharacter(payload, { id:job.target || undefined, requestId:job.id, signal:controller.signal, token })
    ensureActive(token,signal)
    return result
  } catch (err) { if (timedOut && !signal?.aborted) throw errorWith('CHARACTER_SAVE_TIMEOUT',408); throw err }
  finally { clearTimeout(timer); signal?.removeEventListener('abort',abort) }
}
// At most two image uploads, always using the existing direct R2 pipeline.
export async function runCharacterSaveJob(job, token, signal, checkpoint = async () => {}, reportStage = () => {}) {
  // Progress is in memory; only a bounded failure record is stored with the existing job.
  reportStage('SESSION_CHECK', 'CHARACTER')
  ensureActive(token, signal)
  const saveState = async () => { ensureActive(token,signal); await checkpoint(); ensureActive(token,signal) }
  if (!job.saveAttempted) {
    for (const image of job.images) if (image.file && image.uploadedRef && Date.now()-image.uploadedAt >= STALE) { image.uploadedRef=''; image.uploadedAt=0 }
  }
  let next = 0, failure
  const worker = async () => {
    while (!failure) {
      const i = next++
      if (i >= job.images.length) return
      const image = job.images[i]
      if (!image.file || image.uploadedRef) continue
      const photo = i === 0 ? 'PROFILE' : `GALLERY_${i}`
      let stage = 'PREPARE_IMAGE'
      try {
        ensureActive(token,signal)
        diag(photo,stage,'RUNNING')
        reportStage(stage,photo)
        const result = await uploadCharacterImage(image.file,i===0?'profile':'gallery',{ token,signal,prepared:image.prepared,onProgress:(_,step)=>{
          const phase = stepNames[step]
          if (phase && phase !== stage) { diag(photo,stage,'PASS'); stage=phase; reportStage(stage,photo); diag(photo,stage,'RUNNING') }
        } })
        diag(photo,stage,'PASS')
        image.uploadedRef = result.ref; image.uploadedAt=Date.now()
        stage = 'QUEUE_CHECKPOINT'
        reportStage(stage,photo)
        await saveState()
      } catch (err) {
        diag(photo,stage,'FAIL',err)
        if (!failure) { failure = err; job.lastFailure = characterSaveFailure(err,stage,photo) }
        return
      }
    }
  }
  await Promise.all([worker(),worker()])
  if (failure) throw failure
  ensureActive(token,signal)
  const urls=job.images.map(image=>image.uploadedRef || image.url)
  reportStage('VALIDATE_DRAFT','CHARACTER')
  if (urls.some(url=>!url)) throw errorWith('CHARACTER_INVALID_DRAFT',400)
  const previousSaveAttempt=job.saveAttempted
  job.saveAttempted=true
  reportStage('QUEUE_CHECKPOINT','CHARACTER')
  await saveState()
  reportStage('SAVE_CHARACTER','CHARACTER')
  diag('CHARACTER','SAVE_CHARACTER','RUNNING')
  try {
    const result=await withSaveTimeout(job,token,signal,{...job.fields,profile_url:urls[0],gallery_urls:urls.slice(1)})
    diag('CHARACTER','SAVE_CHARACTER','PASS')
    return result
  } catch(err) {
    diag('CHARACTER','SAVE_CHARACTER','FAIL',err)
    job.lastFailure=characterSaveFailure(err,'SAVE_CHARACTER')
    // A retried create first uses the same request ID and refs. Only an explicit
    // media rejection plus an old staged file allows refreshing the media once.
    if (codeOf(err)==='CHARACTER_INVALID_MEDIA' && !job.refreshedMedia && job.images.some(i=>i.file && i.uploadedRef && Date.now()-i.uploadedAt>=STALE)) {
      job.refreshedMedia=true; job.saveAttempted=false
      for (const i of job.images) if (i.file && i.uploadedRef && Date.now()-i.uploadedAt>=STALE) { i.uploadedRef=''; i.uploadedAt=0 }
      await saveState()
      return runCharacterSaveJob(job,token,signal,checkpoint,reportStage)
    }
    // A first, explicitly rejected save can safely return to an editable draft.
    const definitive = ['CHARACTER_INVALID_PAYLOAD','CHARACTER_QUOTA_FULL','CHARACTER_AUTHOR_REQUIRED','CHARACTER_INVALID_MEDIA','CHARACTER_NOT_FOUND','CHARACTER_INVALID_REQUEST_ID','CHARACTER_INVALID_RELATED_STORY','CHARACTER_SEO_CONSENT_INVALID','CHARACTER_SEO_CONSENT_STALE','CHARACTER_SEO_PROFILE_NOT_READY'].includes(codeOf(err))
    if (!previousSaveAttempt && definitive && statusOf(err)>=400 && statusOf(err)<500) { job.saveAttempted=false; await saveState() }
    throw err
  }
}
function retryable(err) {
  const status = statusOf(err), code=codeOf(err)
  if ([408,425,429].includes(status) || status>=500) return true
  if (status>=400) return false
  return err?.name==='TypeError' || /NETWORK|TIMEOUT/.test(code) || /network|offline|failed to fetch|timed? ?out|could not (?:be )?reach/i.test(String(err?.message||''))
}
async function tick(state) {
  if (state.running || runner !== state || !online()) return
  if (!isActiveReaderSession(state.token)) { stop(state); return }
  state.running=true
  const startingGeneration=state.generation
  let job, heartbeat, controller, leaseId, previousFailure
  let stage='QUEUE_CLAIM', photo='CHARACTER'
  try {
    leaseId=crypto.randomUUID()
    job=await claim(state.owner,leaseId)
    if(job && state.lastFault){state.lastFault=null;notify(state.owner,'change')}
    if (!job) {
      const generation=state.generation
      const waiting=await all(state.owner)
      if(runner===state && state.generation===generation && !waiting.some(j=>j.status!=='failed'))stop(state)
      return
    }
    previousFailure=job.lastFailure
    state.currentJob={id:job.id,stage:'QUEUE_CLAIM',photo:'CHARACTER'}
    notify(state.owner,'change')
    controller=new AbortController(); state.controller=controller
    if (runner!==state || !isActiveReaderSession(state.token)) controller.abort()
    heartbeat=setInterval(()=>{fenced(job,leaseId,'renew').then(ok=>{if(!ok)controller.abort()}).catch(()=>controller.abort())},15000)
    await runCharacterSaveJob(job,state.token,controller.signal,async()=>{
      if(!await fenced(job,leaseId)) throw errorWith('CHARACTER_QUEUE_LEASE_LOST')
    },(nextStage,nextPhoto)=>{
      stage=nextStage;photo=nextPhoto
      state.currentJob={id:job.id,stage,photo}
    })
    stage='QUEUE_COMPLETE';photo='CHARACTER'
    if(await fenced(job,leaseId,'delete')) notify(state.owner,'saved')
    else {
      state.lastFault=characterSaveFailure(errorWith('CHARACTER_QUEUE_LEASE_LOST'),'QUEUE_COMPLETE')
      notify(state.owner,'change')
    }
  } catch(err) {
    if(job){
      if(job.lastFailure===previousFailure) job.lastFailure=characterSaveFailure(err,stage,photo)
      const interrupted=controller?.signal.aborted || runner!==state || !isActiveReaderSession(state.token)
      const retry=interrupted || (retryable(err) && (job.attempts<6 || !online() || /NETWORK/.test(codeOf(err))))
      job.status=retry?'queued':'failed'
      job.retryAt=interrupted?0:retry?Date.now()+Math.min(60000,3000*2**Math.min(5,job.attempts-1)):0
      job.leaseId=''; job.leaseUntil=0
      try {
        if(!await fenced(job,leaseId)) state.lastFault=characterSaveFailure(errorWith('CHARACTER_QUEUE_LEASE_LOST'),'QUEUE_CHECKPOINT')
        notify(state.owner,'change')
      } catch (persistError) {
        // The old job remains durable; show the local persistence fault without changing retry policy.
        state.lastFault=characterSaveFailure(persistError,'QUEUE_CHECKPOINT')
        notify(state.owner,'change')
      }
    } else {
      const fault=characterSaveFailure(err,stage,photo)
      const changed=state.lastFault?.code!==fault.code || state.lastFault?.stage!==fault.stage
      state.lastFault=fault
      if(changed)notify(state.owner,'change')
    }
    diag('CHARACTER','QUEUE','FAIL',err)
  } finally {
    if(heartbeat)clearInterval(heartbeat)
    state.controller=null;state.running=false;state.currentJob=null
    if(runner===state && (job || state.generation!==startingGeneration)) queueMicrotask(()=>void tick(state))
  }
}
function stop(state) {
  if(runner===state) runner=null
  state.controller?.abort(); clearInterval(state.timer)
  window.removeEventListener('online',state.wake)
  document.removeEventListener('visibilitychange',state.wake)
  state.unsubscribe?.()
}
export function startCharacterQueue(token=getAuthToken()) {
  let owner
  try { owner=activeOwner(token) } catch { return }
  initChannel()
  if (runner?.started && isActiveReaderSession(runner.token) && runner.owner===owner) { runner.generation++; void tick(runner); return }
  if(runner)stop(runner)
  const state={owner,token,running:false,controller:null,generation:0,started:false}
  runner=state
  state.wake=()=>{if(state.started)void tick(state)}
  try {
    state.unsubscribe=subscribeReaderAccountChanges(()=>{if(!isActiveReaderSession(state.token))stop(state)})
    window.addEventListener('online',state.wake)
    document.addEventListener('visibilitychange',state.wake)
    state.timer=setInterval(state.wake,5000)
    state.started=true
  } catch(err) {
    state.lastFault=characterSaveFailure(err,'QUEUE_START')
    notify(owner,'change')
    return
  }
  notify(owner,'change')
  void tick(state)
}
export async function retryCharacterJob(token,id) {
  const owner=activeOwner(token)
  await tx(['jobs'],'readwrite',(t,set)=>{const store=t.objectStore('jobs'),r=store.get(id);r.onsuccess=()=>{const j=r.result;if(j?.owner!==owner || (j.leaseId && j.leaseUntil>Date.now()))return;store.put({...j,status:'queued',attempts:0,retryAt:0,leaseId:'',leaseUntil:0});set(true)}})
  notify(owner,'change');startCharacterQueue(token)
}
// Only jobs that never reached the final save request may be edited safely.
export async function recoverCharacterJob(token,id) {
  const owner=activeOwner(token)
  const result=await tx(['jobs','drafts'],'readwrite',(t,set,fail)=>{
    const jobs=t.objectStore('jobs'), drafts=t.objectStore('drafts'),r=jobs.get(id)
    r.onsuccess=()=>{
      const j=r.result
      if(j?.owner!==owner || j.status!=='failed' || j.saveAttempted){fail(errorWith('CHARACTER_SAVE_UNCONFIRMED'));return}
      const key=draftId(owner,j.target), existing=drafts.get(key)
      existing.onsuccess=()=>{
        if(existing.result){fail(errorWith('CHARACTER_DRAFT_ALREADY_EXISTS'));return}
        drafts.put({id:key,owner,fields:j.fields,images:j.images.map(i=>({...i,uploadedRef:'',uploadedAt:0})),updatedAt:Date.now()})
        jobs.delete(id);set({target:j.target})
      }
    }
  })
  notify(owner,'change');return result
}


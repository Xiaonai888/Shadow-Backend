// Owner-only, read-only diagnostic for a public Suno song page.
// No media bodies are downloaded, no provider credentials are used or logged.
import {probeSunoMediaCandidates, validateSunoMediaCandidate} from './sunoMediaAccessProbe.js'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_HTML_BYTES = 512 * 1024
const STAGES = Object.freeze(['VALIDATE_URL','FETCH_SONG_PAGE','PARSE_PAGE','LOCATE_AUDIO','DOWNLOAD_READINESS'])

export class SunoDiagnosticError extends Error {
  constructor(code, stage, httpStatus = 400) {
    super(code)
    this.name = 'SunoDiagnosticError'
    this.code = code
    this.stage = stage
    this.httpStatus = httpStatus
  }
}

export function parseSunoSongId(link) {
  if (typeof link !== 'string' || link.length > 2048) throw new SunoDiagnosticError('SUNO_SONG_LINK_INVALID','VALIDATE_URL')
  let url
  try { url = new URL(link) } catch { throw new SunoDiagnosticError('SUNO_SONG_LINK_INVALID','VALIDATE_URL') }
  const match = url.pathname.match(/^\/song\/([^/]+)\/?$/)
  if (url.protocol !== 'https:' || !['suno.com','www.suno.com'].includes(url.hostname) ||
      url.username || url.password || url.port || url.hash || !match || !UUID.test(match[1])) {
    throw new SunoDiagnosticError('SUNO_SONG_LINK_INVALID','VALIDATE_URL')
  }
  return match[1].toLowerCase()
}

// Resolve only provider-owned share redirects, never arbitrary URLs.
async function resolveLink(link, fetchImpl, signal) {
  try { return {id:parseSunoSongId(link),redirects:0} } catch {}
  let u; try {u=new URL(link)} catch {throw new SunoDiagnosticError('SUNO_SONG_LINK_INVALID','VALIDATE_URL')}
  const valid=u=>u.protocol==='https:' && ['suno.com','www.suno.com'].includes(u.hostname) && !u.username && !u.password && !u.port && !u.hash
  if(typeof link!=='string'||link.length>2048||!valid(u)||!/^\/s\/[A-Za-z0-9_-]{1,128}\/?$/.test(u.pathname))throw new SunoDiagnosticError('SUNO_SONG_LINK_INVALID','VALIDATE_URL')
  u.search=''
  for(let i=1;i<=4;i++) {
    let r;try{r=await fetchImpl(u.href,{redirect:'manual',signal,headers:{Accept:'text/html'}})}catch{throw new SunoDiagnosticError(signal.aborted?'SUNO_SHORT_LINK_TIMEOUT':'SUNO_SHORT_LINK_NETWORK_FAILED','RESOLVE_SHORT_LINK',502)}
    await r.body?.cancel().catch(()=>{})
    if(![301,302,303,307,308].includes(r.status))throw new SunoDiagnosticError('SUNO_SHORT_LINK_HTTP_ERROR','RESOLVE_SHORT_LINK',r.status)
    const location=r.headers.get('location');let next
    try{if(!location)throw Error();next=new URL(location,u)}catch{throw new SunoDiagnosticError('SUNO_SHORT_LINK_LOCATION_INVALID','RESOLVE_SHORT_LINK',502)}
    if(!valid(next))throw new SunoDiagnosticError('SUNO_SHORT_LINK_REDIRECT_DENIED','RESOLVE_SHORT_LINK',502)
    try{return {id:parseSunoSongId(next.href),redirects:i}}catch{}
    if(!/^\/s\/[A-Za-z0-9_-]{1,128}\/?$/.test(next.pathname))throw new SunoDiagnosticError('SUNO_SHORT_LINK_TARGET_INVALID','RESOLVE_SHORT_LINK',502)
    u=next
  }
  throw new SunoDiagnosticError('SUNO_SHORT_LINK_REDIRECT_LIMIT','RESOLVE_SHORT_LINK',502)
}

// Inspect explicit JSON string values only. Never guess CDN paths or expose URLs.
function audioValues(html) {
  const normalized=html.replace(/&quot;|&#34;/gi,'"').replace(/\\"/g,'"')
  const values=[];let nullCount=0, invalidCount=0
  for(const m of normalized.matchAll(/"audio_url"\s*:\s*(null|"(?:\\.|[^"\\])*")/gi)) {
    if(m[1]==='null'){nullCount++;continue}
    let value;try{value=JSON.parse(m[1])}catch{invalidCount++;continue}
    if(!value){nullCount++;continue}
    try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port)throw Error();values.push(u)}catch{invalidCount++}
  }
  const placeholder=u=>/\/(?:sil-100|silence|placeholder)(?:\.|\/)/i.test(u.pathname)
  const candidates=values.filter(u=>!placeholder(u))
  return {summary:{nullCount,invalidCount,placeholderCount:values.filter(placeholder).length,candidateCount:candidates.length},
    approvedCandidates:candidates.filter(u=>validateSunoMediaCandidate(u.href)).map(u=>u.href)}
}

const event = (stage,status,code=null,details={}) => ({stage,status,...(code?{code}:{}),...details})
const count = (html, pattern) => (html.match(pattern)||[]).length

// Bounded streaming reader; never buffer arbitrarily large responses.
async function readHtml(response) {
  const length = Number(response.headers?.get('content-length'))
  if (Number.isFinite(length) && length > MAX_HTML_BYTES) throw new SunoDiagnosticError('SUNO_PAGE_TOO_LARGE','FETCH_SONG_PAGE',502)
  const reader=response.body?.getReader()
  if (!reader) throw new SunoDiagnosticError('SUNO_PAGE_EMPTY','FETCH_SONG_PAGE',502)
  let size=0, text='';const decoder=new TextDecoder()
  try {
    while(true) {
      const {value,done}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>MAX_HTML_BYTES)throw new SunoDiagnosticError('SUNO_PAGE_TOO_LARGE','FETCH_SONG_PAGE',502)
      text+=decoder.decode(value,{stream:true})
    }
    return {text:text+decoder.decode(),bytes:size}
  } finally {await reader.cancel().catch(()=>{})}
}

export async function inspectSunoSongPage(link, {fetchImpl=globalThis.fetch, timeoutMs=12000}={}) {
  const stages=[]
  let id, response, content
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),Math.min(Math.max(timeoutMs,1000),20000))
  try {
    const resolved=await resolveLink(link,fetchImpl,controller.signal);id=resolved.id
    stages.push(event('VALIDATE_URL','pass'))
    if(resolved.redirects)stages.push(event('RESOLVE_SHORT_LINK','pass',null,{redirects:resolved.redirects}))
  } catch(error) {
    clearTimeout(timer)
    if(error.stage==='RESOLVE_SHORT_LINK')stages.push(event('VALIDATE_URL','pass'))
    stages.push(event(error.stage||'VALIDATE_URL','fail',error.code,{httpStatus:error.httpStatus}))
    return {ok:false,code:error.code,stage:error.stage,stages}
  }
  const target=`https://suno.com/song/${id}`
  try {
    try {response=await fetchImpl(target,{redirect:'error',signal:controller.signal,headers:{Accept:'text/html'}})}
    catch {throw new SunoDiagnosticError(controller.signal.aborted?'SUNO_PAGE_TIMEOUT':'SUNO_PAGE_NETWORK_FAILED','FETCH_SONG_PAGE',502)}
    if(!response.ok) {await response.body?.cancel().catch(()=>{});throw new SunoDiagnosticError('SUNO_PAGE_HTTP_ERROR','FETCH_SONG_PAGE',response.status)}
    const type=(response.headers?.get('content-type')||'').toLowerCase()
    if(!type.includes('text/html')) {await response.body?.cancel().catch(()=>{});throw new SunoDiagnosticError('SUNO_PAGE_CONTENT_TYPE_INVALID','FETCH_SONG_PAGE',502)}
    content=await readHtml(response)
    stages.push(event('FETCH_SONG_PAGE','pass',null,{httpStatus:response.status,bytes:content.bytes}))
  } catch(error) {
    const safe=error instanceof SunoDiagnosticError?error:new SunoDiagnosticError('SUNO_PAGE_READ_FAILED','FETCH_SONG_PAGE',502)
    stages.push(event('FETCH_SONG_PAGE','fail',safe.code,{httpStatus:safe.httpStatus}))
    return {ok:false,code:safe.code,stage:safe.stage,stages}
  } finally {clearTimeout(timer)}
  const html=content.text
  const metadata={songIdPresent:html.toLowerCase().includes(id),titleMarkerCount:count(html,/og:title/gi),
    coverMarkerCount:count(html,/og:image/gi),audioKeyCount:count(html,/audio_url/gi),
    mp3MarkerCount:count(html,/\.mp3\b/gi),placeholderPresent:/sil-100\.mp3/i.test(html)}
  stages.push(event('PARSE_PAGE',metadata.songIdPresent?'pass':'fail',metadata.songIdPresent?null:'SUNO_SONG_ID_NOT_IN_PAGE'))
  if(!metadata.songIdPresent) return {ok:false,code:'SUNO_SONG_ID_NOT_IN_PAGE',stage:'PARSE_PAGE',stages,metadata}
  const parsed=audioValues(html)
  metadata.audioValues=parsed.summary
  const candidateFound=metadata.audioKeyCount>0 || metadata.mp3MarkerCount>0
  const placeholderOnly = metadata.placeholderPresent && metadata.mp3MarkerCount === 1 && metadata.audioValues.candidateCount === 0
  const locateCode = !candidateFound ? 'SUNO_AUDIO_URL_NOT_FOUND' :
    metadata.audioValues.candidateCount>0 ? 'SUNO_AUDIO_VALUE_UNVERIFIED' :
    placeholderOnly ? 'SUNO_PLACEHOLDER_AUDIO_DETECTED' : metadata.audioValues.nullCount>0 ? 'SUNO_AUDIO_VALUE_EMPTY' : 'SUNO_AUDIO_MARKER_UNVERIFIED'
  stages.push(event('LOCATE_AUDIO',candidateFound?'warning':'fail',locateCode))
  // HEAD-only: no audio body; no redirects; no signed URLs in the result.
  const media=await probeSunoMediaCandidates(parsed.approvedCandidates,{fetchImpl})
  stages.push(event('MEDIA_ACCESS',media.status,media.code,{checked:media.checked,results:media.results}))
  // Headers do not imply valid audio content, authorization or a successful download.
  stages.push(event('DOWNLOAD_READINESS','unknown','SUNO_REAL_AUDIO_UNVERIFIED'))
  return {ok:true,code:'SUNO_DIAGNOSTICS_COMPLETE',stage:'DOWNLOAD_READINESS',stages,metadata,songUrl:target,
    realAudioConfirmed:false,downloadTested:false,help:'Media header checks do not establish a valid downloadable song file.'}
}

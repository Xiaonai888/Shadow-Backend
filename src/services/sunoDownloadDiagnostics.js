// Owner-only, read-only diagnostic for a public Suno song page.
// No media is downloaded, no provider credentials are used or logged.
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
  let id
  try { id=parseSunoSongId(link);stages.push(event(STAGES[0],'pass')) }
  catch(error) { stages.push(event(STAGES[0],'fail',error.code));return {ok:false,code:error.code,stage:error.stage,stages} }
  const target=`https://suno.com/song/${id}`
  let response, content
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),Math.min(Math.max(timeoutMs,1000),20000))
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
  const candidateFound=metadata.audioKeyCount>0 || metadata.mp3MarkerCount>0
  const placeholderOnly = metadata.placeholderPresent && metadata.mp3MarkerCount === 1
  const locateCode = !candidateFound ? 'SUNO_AUDIO_URL_NOT_FOUND' :
    placeholderOnly ? 'SUNO_PLACEHOLDER_AUDIO_DETECTED' : 'SUNO_AUDIO_MARKER_UNVERIFIED'
  stages.push(event('LOCATE_AUDIO',candidateFound?'warning':'fail',locateCode))
  // HTML markers are not download rights or proof of a real song audio URL.
  stages.push(event('DOWNLOAD_READINESS','unknown','SUNO_REAL_AUDIO_UNVERIFIED'))
  return {ok:true,code:'SUNO_DIAGNOSTICS_COMPLETE',stage:'DOWNLOAD_READINESS',stages,metadata,
    realAudioConfirmed:false,downloadTested:false,help:'Public HTML markers do not establish a valid downloadable song file.'}
}

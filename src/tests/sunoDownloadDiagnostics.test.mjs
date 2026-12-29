import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectSunoSongPage, parseSunoSongId } from '../services/sunoDownloadDiagnostics.js'
import { callSunoAccountTool } from '../services/sunoMcpAccountRpc.js'
const id='75322d76-b46f-41aa-a197-e955cc911059'
const song=`https://suno.com/song/${id}`
const html=(s,headers={})=>new Response(s,{status:200,headers:{'content-type':'text/html',...headers}})
const props={accessToken:'secret-token',protocolVersion:'2025-11-25',name:'audio-download',args:{songId:id}}

test('validates only full Suno song URLs and removes share tracking',()=>{
 assert.equal(parseSunoSongId(song+'?sh=share-code'),id)
 for(const input of ['https://evil.test/song/'+id,'https://suno.com/s/share','http://suno.com/song/'+id,'https://suno.com/song/no','https://a.suno.com/song/'+id,'https://suno.com/song/'+id+'#fragment'])
   assert.throws(()=>parseSunoSongId(input),/SUNO_SONG_LINK_INVALID/)
})
test('safe metadata diagnostics mark placeholder as unverified, never download-ready',async()=>{
 let requested
 const fetchImpl=async(url,opts)=>{requested={url,opts};return html(`<h1>${id}</h1><meta property="og:title"><meta property="og:image"><script>{"audio_url":"https://cdn-o.suno.com/sil-100.mp3"}</script>`) }
 const r=await inspectSunoSongPage(song,{fetchImpl})
 assert.equal(r.ok,true)
 assert.equal(r.metadata.placeholderPresent,true)
 assert.equal(r.realAudioConfirmed,false)
 assert.equal(r.downloadTested,false)
 assert.equal(r.stages.at(-1).code,'SUNO_REAL_AUDIO_UNVERIFIED')
 assert.equal(r.stages.find(s=>s.stage==='LOCATE_AUDIO').code,'SUNO_PLACEHOLDER_AUDIO_DETECTED')
 assert.equal(requested.url,song)
 assert.equal(requested.opts.redirect,'error')
 assert.equal(JSON.stringify(r).includes('https://cdn-o.'),false)
})
test('response HTTP, timeout, and bad media type retain precise failure stage',async()=>{
 const http=await inspectSunoSongPage(song,{fetchImpl:async()=>new Response('Denied',{status:403})})
 assert.equal(http.code,'SUNO_PAGE_HTTP_ERROR')
 assert.equal(http.stage,'FETCH_SONG_PAGE')
 assert.equal(http.stages.at(-1).httpStatus,403)
 const wrong=await inspectSunoSongPage(song,{fetchImpl:async()=>new Response('{}',{headers:{'content-type':'application/json'}})})
 assert.equal(wrong.code,'SUNO_PAGE_CONTENT_TYPE_INVALID')
 const net=await inspectSunoSongPage(song,{fetchImpl:async()=>{throw Error('private details')}})
 assert.equal(net.code,'SUNO_PAGE_NETWORK_FAILED')
 assert.ok(!JSON.stringify(net).includes('private details'))
})
test('rejects oversized HTML without returning provider content',async()=>{
 const report=await inspectSunoSongPage(song,{fetchImpl:async()=>html('x'.repeat(512*1024+1))})
 assert.equal(report.code,'SUNO_PAGE_TOO_LARGE')
})
test('MCP HTTP errors include safe stage but never credentials',async()=>{
 await assert.rejects(callSunoAccountTool({...props,fetchImpl:async()=>new Response('secret-token',{status:403})}),e=>{
  assert.equal(e.code,'SUNO_MCP_HTTP_ERROR')
  assert.equal(e.stage,'MCP_HTTP_RESPONSE')
  assert.equal(e.httpStatus,403)
  assert.ok(!JSON.stringify(e.diagnostics).includes('secret-token'))
  return true
 })
})
test('MCP rejects malformed provider result with parse stage',async()=>{
 const broken=async()=>new Response('{not-json',{headers:{'content-type':'application/json'}})
 await assert.rejects(callSunoAccountTool({...props,fetchImpl:broken}),e=>e.code==='SUNO_MCP_RESPONSE_INVALID'&&e.stage==='MCP_RESPONSE_PARSE')
})

test('short links resolve manually to canonical song',async()=>{let calls=0;const r=await inspectSunoSongPage('https://suno.com/s/abc',{fetchImpl:async(url,opts)=>{calls++;if(calls===1){assert.equal(opts.redirect,'manual');return new Response(null,{status:307,headers:{location:'/song/'+id+'?sh=abc'}})}assert.equal(url,song);return html(id+' {"audio_url":null}') }});assert.equal(r.songUrl,song);assert.equal(r.metadata.audioValues.nullCount,1);assert.equal(r.realAudioConfirmed,false)})
test('external redirect is blocked before request',async()=>{let calls=0;const r=await inspectSunoSongPage('https://suno.com/s/abc',{fetchImpl:async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://evil.test/song/'+id}})}});assert.equal(calls,1);assert.equal(r.code,'SUNO_SHORT_LINK_REDIRECT_DENIED')})
test('explicit candidate is counted but never exposed or considered authorized',async()=>{const r=await inspectSunoSongPage(song,{fetchImpl:async()=>html(id+' {"audio_url":"https://cdn.example/song.mp3?secret=private"}')});assert.equal(r.metadata.audioValues.candidateCount,1);assert.equal(r.realAudioConfirmed,false);assert.ok(!JSON.stringify(r).includes('private'))})

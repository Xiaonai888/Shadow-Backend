import test from 'node:test'
import assert from 'node:assert/strict'
import {probeSunoMediaCandidates,validateSunoMediaCandidate} from '../services/sunoMediaAccessProbe.js'
import {inspectSunoSongPage} from '../services/sunoDownloadDiagnostics.js'
const songId='75322d76-b46f-41aa-a197-e955cc911059'
const song='https://suno.com/song/'+songId
const asset='https://cdn-o.suno.com/example.mp3?token=PRIVATE'
const html=source=>new Response(source,{headers:{'content-type':'text/html'}})

test('allowlist excludes untrusted, internal, credentialed and placeholder media URLs',()=>{
 for(const url of ['https://localhost/song.mp3','https://cdn-o.suno.com.evil.test/track.mp3',
  'http://cdn-o.suno.com/track.mp3','https://user:pass@cdn-o.suno.com/track.mp3',
  'https://cdn-o.suno.com/sil-100.mp3','https://cdn-o.suno.com/track.mp3#fragment',
  'https://cdn-o.suno.com/track.txt'])assert.equal(validateSunoMediaCandidate(url),false,url)
 assert.equal(validateSunoMediaCandidate(asset),true)
})

test('HEAD checks media without fetching bodies or leaking signed URLs',async()=>{
 const calls=[]
 const report=await probeSunoMediaCandidates([asset],{fetchImpl:async(url,options)=>{
  calls.push({url,options})
  return new Response(null,{headers:{'content-type':'audio/mpeg','content-length':'5000000'}})
 }})
 assert.equal(report.code,'SUNO_MEDIA_HEADERS_ONLY')
 assert.equal(report.status,'warning')
 assert.equal(report.results[0].fileBytes,5000000)
 assert.equal(calls.length,1)
 assert.equal(calls[0].options.method,'HEAD')
 assert.equal(calls[0].options.redirect,'manual')
 assert.ok(!JSON.stringify(report).includes('PRIVATE'))
})

test('denial, bad content type and short placeholder-like responses are classified',async()=>{
 const variants=[
  [new Response(null,{status:403}),'SUNO_MEDIA_ACCESS_DENIED'],
  [new Response(null,{headers:{'content-type':'text/html'}}),'SUNO_MEDIA_CONTENT_TYPE_UNVERIFIED'],
  [new Response(null,{headers:{'content-type':'audio/mpeg','content-length':'4844'}}),'SUNO_MEDIA_TOO_SMALL'],
 ]
 for(const [response,code] of variants){
  const report=await probeSunoMediaCandidates([asset],{fetchImpl:async()=>response})
  assert.equal(report.results[0].code,code)
 }
})

test('no approved candidates means no network request',async()=>{
 const report=await probeSunoMediaCandidates(['https://evil.test/file.mp3'],{fetchImpl:()=>{throw Error('must not request')}})
 assert.equal(report.checked,0)
 assert.equal(report.code,'SUNO_NO_APPROVED_MEDIA_CANDIDATE')
})

test('diagnostic integrates media HEAD but never marks audio downloadable',async()=>{
 const calls=[]
 const report=await inspectSunoSongPage(song,{fetchImpl:async(url,opts)=>{
  calls.push({url,opts})
  if(opts.method==='HEAD')return new Response(null,{headers:{'content-type':'audio/mpeg','content-length':'7000000'}})
  return html(`${songId} {"audio_url":"${asset}"}`)
 }})
 assert.equal(calls.length,2)
 assert.equal(report.stages.find(x=>x.stage==='MEDIA_ACCESS').code,'SUNO_MEDIA_HEADERS_ONLY')
 assert.equal(report.realAudioConfirmed,false)
 assert.equal(report.downloadTested,false)
 assert.ok(!JSON.stringify(report).includes('PRIVATE'))
})


test('previous placeholder diagnostic stays unverified without HEAD',async()=>{
 let calls=0
 const report=await inspectSunoSongPage(song,{fetchImpl:async()=>{
  calls++
  return html(`${songId} <meta property="og:title"><meta property="og:image"><script>{"audio_url":"https://cdn-o.suno.com/sil-100.mp3"}</script>`)
 }})
 assert.equal(calls,1)
 assert.equal(report.stages.find(x=>x.stage==='LOCATE_AUDIO').code,'SUNO_PLACEHOLDER_AUDIO_DETECTED')
 assert.equal(report.stages.find(x=>x.stage==='MEDIA_ACCESS').code,'SUNO_NO_APPROVED_MEDIA_CANDIDATE')
 assert.equal(report.realAudioConfirmed,false)
})

test('previous short-link resolution remains canonical and bounded',async()=>{
 const calls=[]
 const report=await inspectSunoSongPage('https://suno.com/s/short',{fetchImpl:async(url,opts)=>{
  calls.push({url,opts})
  if(calls.length===1)return new Response(null,{status:307,headers:{location:'/song/'+songId+'?sh=short'}})
  return html(`${songId} {"audio_url":null}`)
 }})
 assert.equal(report.songUrl,song)
 assert.equal(report.stages.find(x=>x.stage==='RESOLVE_SHORT_LINK').redirects,1)
 assert.equal(report.metadata.audioValues.nullCount,1)
 assert.equal(calls.length,2)
})

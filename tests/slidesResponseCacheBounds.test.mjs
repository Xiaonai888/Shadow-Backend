import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'

// Isolate the side-effect-only runtime memory inspector registration so the
// regression tests also run without importing unrelated backend dependencies.
const path = new URL('../src/services/slidesResponseCache.service.js', import.meta.url)
const source = readFileSync(path,'utf8')
const importLine = "import { registerRuntimeInspectable } from './runtimeMemoryInspector.service.js'"
assert.ok(source.includes(importLine),'slides cache must preserve inspector integration')
const isolatedSource = source.replace(importLine,'const registerRuntimeInspectable = () => {}')
const {cacheSlidesResponse,invalidateSlidesResponseCache} = await import(`data:text/javascript;base64,${Buffer.from(isolatedSource).toString('base64')}`)

const request = (section='home') => ({method:'GET',path:'/',query:{section_key:section}})
function run(req, origin) {
  return new Promise((resolve,reject) => {
    const res=new EventEmitter()
    res.statusCode=200;res.headersSent=false;res.writableEnded=false;res.destroyed=false
    res.headers={};res.setHeader=(k,v)=>{res.headers[k]=v;return res}
    res.getHeader=k=>res.headers[k]
    res.status=n=>{res.statusCode=n;return res}
    res.json=body=>{res.headersSent=true;res.writableEnded=true;res.emit('finish');resolve({body,headers:res.headers});return res}
    try {cacheSlidesResponse(req,res,()=>Promise.resolve().then(()=>origin(req,res)).catch(reject))} catch(e){reject(e)}
  })
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

test('ten simultaneous slide requests share one origin request',async()=>{
  invalidateSlidesResponseCache()
  let calls=0
  const origin=async(_req,res)=>{calls++;await delay(5);res.json({ok:true,slides:[1,2]})}
  const responses=await Promise.all(Array.from({length:10},()=>run(request(),origin)))
  assert.equal(calls,1)
  assert.ok(responses.every(x=>x.body.slides.length===2))
  assert.equal(responses.filter(x=>x.headers['X-Shadow-Slides-Cache']==='WAIT').length,9)
  assert.equal((await run(request(),origin)).headers['X-Shadow-Slides-Cache'],'HIT')
})

test('LRU retains hot slide views instead of evicting them',async()=>{
  invalidateSlidesResponseCache()
  let calls=0
  const origin=(req,res)=>{calls++;res.json({ok:true,section:req.query.section_key})}
  for(let i=0;i<100;i++) await run(request(String(i)),origin)
  await run(request('0'),origin)
  await run(request('100'),origin)
  assert.equal((await run(request('0'),origin)).headers['X-Shadow-Slides-Cache'],'HIT')
  assert.equal((await run(request('1'),origin)).headers['X-Shadow-Slides-Cache'],'MISS')
  assert.equal(calls,102)
})

test('oversized slide responses are never cached',async()=>{
  invalidateSlidesResponseCache()
  let calls=0
  const origin=(_req,res)=>{calls++;res.json({ok:true,slides:[{text:'x'.repeat(300000)}]})}
  await run(request(),origin);await run(request(),origin)
  assert.equal(calls,2)
})

test('admin mutation invalidation detaches pending slide responses',async()=>{
  invalidateSlidesResponseCache()
  let release
  const gate=new Promise(resolve=>{release=resolve})
  let calls=0
  const origin=async(_req,res)=>{const n=++calls;if(n===1)await gate;res.json({ok:true,version:n})}
  const first=run(request(),origin)
  const second=run(request(),origin)
  await Promise.resolve();await Promise.resolve()
  invalidateSlidesResponseCache();release()
  const [a,b]=await Promise.all([first,second])
  assert.equal(a.body.version,1)
  assert.equal(b.body.version,2)
  assert.equal((await run(request(),origin)).body.version,2)
  assert.equal(calls,2)
})

test('slide cache remains hot without forced polling until explicit invalidation',async()=>{
  invalidateSlidesResponseCache()
  const original=Date.now
  let clock=1000000,calls=0
  Date.now=()=>clock
  try {
    const origin=(_req,res)=>{calls++;res.json({ok:true,version:calls})}
    await run(request(),origin)
    clock+=12*60*60*1000
    assert.equal((await run(request(),origin)).body.version,1)
    invalidateSlidesResponseCache()
    assert.equal((await run(request(),origin)).body.version,2)
    assert.equal(calls,2)
  } finally {Date.now=original}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeShard, normalizeStoryPreview, contentHash } from '../cloudflare/story-seo/stock.mjs'
import { renderPreview, renderShard, INDEX_ROBOTS } from '../cloudflare/story-seo/render.mjs'
import { validateSeoSourceRecord } from '../src/services/seo/seoSourcePolicy.service.js'
import { collectPublishPages, planShard } from '../src/services/seo/seoPublishPlan.service.js'
const origin = 'https://www.shadowerabook.site'
const id = 'ab000000-0000-0000-0000-000000000001'
const base = {id,title:'A story',language:'km'}
const preview = {author:'Author <&>',type:'novel',genre:'Romance',summary:'<script>not executable</script>'}
const entry = {prefix:'ab',count:1,hash:'0'.repeat(64)}
const signal = new AbortController().signal
const raw = {...base,eligible:true,preview}
const unpack = x => JSON.parse(new TextDecoder().decode(x.bytes))
test('legacy source, stock and preview remain valid and title-only',()=>{
 assert.deepEqual(validateSeoSourceRecord({...base,eligible:true}),{...base,eligible:true})
 assert.deepEqual(normalizeShard([base],entry),[base])
 const html=renderPreview(base,origin)
 assert.doesNotMatch(html,/<dl>|<section>|<img|<script/)
 assert.ok(html.includes('/story/'+id))
})
test('only bounded, explicitly approved fields are accepted',()=>{
 assert.deepEqual(normalizeStoryPreview(preview),preview)
 for(const p of [{},{author:'a',private_notes:'secret'},{summary:'x'.repeat(201)},{summary:'\nsecret'},{type:'unknown'},{author:null},{cover:'https://example.com/a.webp'},{episodes:[]}]) {
  assert.throws(()=>validateSeoSourceRecord({...raw,preview:p}),{code:'SEO_SOURCE_RECORD_INVALID'})
  assert.throws(()=>normalizeShard([{...base,preview:p}],entry))
 }
 assert.throws(()=>validateSeoSourceRecord({...raw,eligible:false}))
 assert.throws(()=>normalizeShard([{...base,description:'secret'}],entry))
 assert.equal(normalizeStoryPreview({summary:'😀'.repeat(200)}).summary.length,400)
})
test('full source to immutable stock preserves optional fields, escapes HTML and keeps login route',async()=>{
 const page=await collectPublishPages({readPage:async()=>({through:1,items:[raw],complete:true,nextCursor:null})},'full',0,signal)
 const planned=await planShard({mode:'full',prefix:'ab',items:page.items,store:{},signal})
 const rows=normalizeShard(unpack(planned),planned.entry)
 assert.deepEqual(rows,[{...base,preview}])
 assert.equal(await contentHash(planned.bytes),planned.entry.hash)
 assert.equal(rows[0].eligible,undefined)
 const html=renderPreview(rows[0],origin)
 assert.match(html,/Author &lt;&amp;&gt;/)
 assert.match(html,/&lt;script&gt;not executable&lt;\/script&gt;/)
 assert.doesNotMatch(html,/<script|<img|\/api\//)
 assert.ok(html.includes('/story/'+id))
 assert.ok(html.includes(INDEX_ROBOTS))
 assert.ok(renderShard(rows,origin).includes('/story-preview/'+id))
 assert.ok(!renderShard(rows,origin).includes(preview.summary))
})
test('incremental upsert replaces optional fields and removal drops record',async()=>{
 const first=await planShard({mode:'full',prefix:'ab',items:[raw],store:{},signal})
 const store={readShard:async()=>unpack(first)}
 const oldEntry=first.entry
 const page=await collectPublishPages({readPage:async()=>({through:2,items:[{id,revision:2,kind:'upsert',record:{...base,eligible:true}}],complete:true,nextCursor:null})},'incremental',1,signal)
 const next=await planShard({mode:'incremental',prefix:'ab',items:page.items,oldEntry,store,signal})
 assert.deepEqual(unpack(next),[base]);assert.notEqual(next.entry.hash,oldEntry.hash)
 assert.equal(await planShard({mode:'incremental',prefix:'ab',items:[{id,kind:'remove'}],oldEntry,store,signal}),null)
})
test('canonical field ordering keeps identical preview hashes',async()=>{
 const a=await planShard({mode:'full',prefix:'ab',items:[raw],store:{},signal})
 const b=await planShard({mode:'full',prefix:'ab',items:[{...raw,preview:{summary:preview.summary,genre:preview.genre,type:preview.type,author:preview.author}}],store:{},signal})
 assert.equal(a.entry.hash,b.entry.hash)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeStoryPreview, normalizeCoverCandidate, publicStoryCover, normalizeShard, MANIFEST_KEY, shardKey, contentHash } from '../cloudflare/story-seo/stock.mjs'
import { renderPreview, renderShard, INDEX_ROBOTS, IMAGE_INDEX_ROBOTS } from '../cloudflare/story-seo/render.mjs'
import { handleStorySeo } from '../cloudflare/story-seo/worker.mjs'
const origin='https://www.shadowerabook.site', media='https://media.example.com', id='ab000000-0000-0000-0000-000000000001'
const cover=media+'/story-covers/owner-1/1234-abc.webp'
const base={id,title:'Story <&>',language:'en'}, row={...base,preview:{cover,author:'Author'}}
const entry={prefix:'ab',count:1,hash:'0'.repeat(64)}
test('only known public cover shape; no tokens or private paths',()=>{
 assert.equal(normalizeStoryPreview({cover}).cover,cover)
 for(const url of [cover+'?token=1',cover+'#a',cover.replace('story-covers','character-media'),cover.replace('story-covers','episode-covers'),cover.replace('https:','http:'),cover.replace('/owner-1/','/%2e%2e/'),cover.replace('media.example.com','user@media.example.com'),cover.replace('.webp','.svg')]) {
  assert.equal(normalizeCoverCandidate(url),null);assert.throws(()=>normalizeStoryPreview({cover:url}))
 }
 assert.throws(()=>normalizeStoryPreview({cover,private_notes:'secret'}))
})
test('legacy stock and enriched stock still valid',()=>{
 assert.deepEqual(normalizeShard([base],entry),[base]);assert.deepEqual(normalizeShard([row],entry),[row])
})
test('only exact configured custom origin permits public image',()=>{
 assert.equal(publicStoryCover(row,media+'/'),cover)
 for(const host of [undefined,'https://other.example.com','https://media.example.com.evil.test','https://media.example.com/path','https://a.r2.dev']) assert.equal(publicStoryCover(row,host),null)
 assert.equal(publicStoryCover({...row,preview:{cover:cover.replace(media,'https://other.example.com')}},media),null)
})
test('HTML and image sitemap agree; no image when not approved',()=>{
 const html=renderPreview(row,origin,media),xml=renderShard([row],origin,media)
 assert.ok(html.includes(IMAGE_INDEX_ROBOTS));assert.ok(html.includes(`src="${cover}"`));assert.ok(html.includes('alt="Story &lt;&amp;&gt;"'));assert.ok(html.includes('/story/'+id))
 assert.ok(xml.includes(`<image:loc>${cover}</image:loc>`));assert.match(xml,/xmlns:image=/)
 for(const host of [undefined,'https://other.example.com']) {assert.ok(renderPreview(row,origin,host).includes(INDEX_ROBOTS));assert.doesNotMatch(renderPreview(row,origin,host),/<img/);assert.doesNotMatch(renderShard([row],origin,host),/image:/)}
})
test('worker headers agree with HTML and no additional R2 reads',async()=>{
 const now=1800000000000, raw=new TextEncoder().encode(JSON.stringify([row])),hash=await contentHash(raw)
 const manifest=new TextEncoder().encode(JSON.stringify({version:1,siteOrigin:origin,revision:1,publishedAt:now,shards:[{prefix:'ab',count:1,hash}]}))
 const data=new Map([[MANIFEST_KEY,manifest],[shardKey('ab',hash),raw]]);let calls=0
 const limiter={limit:async()=>({success:true})},env={SHADOW_STORY_STATIC_SEO_ENABLED:'true',SEO_SITE_ORIGIN:origin,R2_PUBLIC_URL:media,SEO_PREVIEW_LIMITER:limiter,SEO_SITEMAP_LIMITER:limiter,SEO_STOCK:{get:async k=>{calls++;const a=data.get(k);return a?{size:a.byteLength,arrayBuffer:async()=>a.buffer}:null}}}
 const request=()=>handleStorySeo(new Request(origin+'/story-preview/'+id,{headers:{'CF-Connecting-IP':'192.0.2.1'}}),env,{}, {cache:null,now:()=>now})
 let res=await request();assert.equal(res.status,200);assert.equal(res.headers.get('X-Robots-Tag'),IMAGE_INDEX_ROBOTS);assert.ok(res.headers.get('Content-Security-Policy').includes('img-src '+media));assert.ok((await res.text()).includes('<img'));assert.equal(calls,2)
 delete env.R2_PUBLIC_URL;res=await request();assert.equal(res.headers.get('X-Robots-Tag'),INDEX_ROBOTS);assert.doesNotMatch(await res.text(),/<img/);assert.equal(calls,4)
 env.SEO_PREVIEW_LIMITER={limit:async()=>({success:false})};assert.equal((await request()).status,429);assert.equal(calls,4)
})

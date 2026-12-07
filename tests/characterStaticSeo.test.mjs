import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeStock,normalizeIndex,renderPreview,renderShard,shardKey,INDEX_KEY,SITE} from '../cloudflare/character-seo/static-stock.mjs'
import {handleStaticSeo} from '../cloudflare/character-seo/static-worker.mjs'
const id='ab123456-1234-1234-1234-123456789abc', path='/character-preview/'+id
const row={id,name:'A <script> & B',story:'The Moon',biography:'SECRET',private_notes:'SECRET',profile_url:'https://example.com/secret'}
const stock=(items=[row],revision='1')=>({ok:true,shard:'ab',revision,items})
function harness(){
 const objects=new Map(),cached=new Map(),jobs=[];let head=0,get=0
 const set=(key,data,etag)=>objects.set(key,{body:JSON.stringify(data),etag})
 const env={CHARACTER_STATIC_SEO_ENABLED:'true',SEO_PREVIEW_LIMITER:{limit:async()=>({success:true})},SEO_SITEMAP_LIMITER:{limit:async()=>({success:true})},SEO_STOCK:{async head(k){head++;const x=objects.get(k);return x?{etag:x.etag,size:x.body.length}:null},async get(k){get++;const x=objects.get(k);return x?{etag:x.etag,size:x.body.length,text:async()=>x.body}:null}}}
 const cache={async match(k){return cached.get(k.url)?.clone()},async put(k,v){cached.set(k.url,v.clone())}}
 const ctx={waitUntil(p){jobs.push(p)}}
 const run=async(p=path,method='GET')=>{const r=await handleStaticSeo(new Request(SITE+p,{method}),env,ctx,{cache});await Promise.all(jobs.splice(0));return r}
 set(shardKey('ab'),stock(),'v1');set(INDEX_KEY,{shards:['ab']},'i1');return {env,run,set,objects,counts:()=>({head,get})}
}
test('minimal stock projection and HTML escaping',()=>{const s=normalizeStock(stock(),'ab');assert.deepEqual(Object.keys(s.items[0]),['id','name','story']);const html=renderPreview(s.items[0]);assert.match(html,/A &lt;script&gt; &amp; B/);assert.ok(!html.includes('SECRET'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.doesNotMatch(html,/example\.com/)})
test('optional story omitted',()=>{const s=normalizeStock(stock([{id,name:'A'}]),'ab');assert.equal(s.items[0].story,undefined);assert.ok(!renderPreview(s.items[0]).includes('Story:'))})
test('wrong shard, invalid ID, duplicates rejected',()=>{assert.throws(()=>normalizeStock(stock(),'ac'));assert.throws(()=>normalizeStock(stock([row,row]),'ab'));assert.throws(()=>normalizeStock(stock([{...row,id:'bad'}]),'ab'))})
test('invalid revision and excessive rows rejected',()=>{assert.throws(()=>normalizeStock(stock([row],'0'),'ab'));assert.throws(()=>normalizeStock(stock(Array(10001).fill(row)),'ab'))})
test('index validates unique safe shards',()=>{assert.deepEqual(normalizeIndex({shards:['ff','ab']}),{shards:['ab','ff']});assert.throws(()=>normalizeIndex({shards:['ab','ab']}));assert.throws(()=>normalizeIndex({shards:['../']}))})
test('sitemap lists previews, never authenticated detail',()=>{const xml=renderShard(normalizeStock(stock(),'ab'));assert.match(xml,/character-preview/);assert.ok(!xml.includes('/event/characters/'))})
test('disabled by default: zero stock calls',async()=>{const h=harness();delete h.env.CHARACTER_STATIC_SEO_ENABLED;const r=await h.run();assert.equal(r.status,404);assert.deepEqual(h.counts(),{head:0,get:0})})
test('cache hit reads HEAD only, not body',async()=>{const h=harness();assert.equal((await h.run()).status,200);assert.equal((await h.run()).status,200);assert.deepEqual(h.counts(),{head:2,get:1})})
test('change of ETag never serves previous cached record',async()=>{const h=harness();await h.run();h.set(shardKey('ab'),stock([{...row,name:'Updated'}],'2'),'v2');const r=await h.run();assert.match(await r.text(),/Updated/);assert.deepEqual(h.counts(),{head:2,get:2})})
test('removed public record becomes 404 despite old cached shard',async()=>{const h=harness();await h.run();h.set(shardKey('ab'),stock([],'2'),'v2');const r=await h.run();assert.equal(r.status,404);assert.equal(r.headers.get('X-Robots-Tag'),'noindex')})
test('missing shard never falls back to backend',async()=>{const h=harness();h.objects.delete(shardKey('ab'));assert.equal((await h.run()).status,404);assert.deepEqual(h.counts(),{head:1,get:0})})
test('R2 outage is 503',async()=>{const h=harness();h.env.SEO_STOCK.head=async()=>{throw Error('outage')};const r=await h.run();assert.equal(r.status,503);assert.equal(r.headers.get('Retry-After'),'60')})
test('sitemap and HEAD request',async()=>{const h=harness();const r=await h.run('/sitemap-characters.xml');assert.match(await r.text(),/sitemap-characters-ab.xml/);const s=await h.run('/sitemap-characters-ab.xml');assert.match(await s.text(),/character-preview/);assert.equal(await (await h.run(path,'HEAD')).text(),'')})
test('invalid routes and methods no storage',async()=>{const h=harness();assert.equal((await h.run('/event/characters/'+id)).status,404);assert.equal((await h.run('/character-preview/no')).status,404);assert.equal((await h.run(path,'POST')).status,405);assert.deepEqual(h.counts(),{head:0,get:0})})

test('rate limited before any R2 call',async()=>{const h=harness();h.env.SEO_PREVIEW_LIMITER.limit=async()=>({success:false});assert.equal((await h.run()).status,429);assert.deepEqual(h.counts(),{head:0,get:0})})
test('missing rate limit binding fails closed',async()=>{const h=harness();delete h.env.SEO_SITEMAP_LIMITER;assert.equal((await h.run('/sitemap-characters.xml')).status,503);assert.deepEqual(h.counts(),{head:0,get:0})})

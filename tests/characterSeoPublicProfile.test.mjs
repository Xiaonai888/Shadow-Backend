import test from 'node:test'
import assert from 'node:assert/strict'
import {SITE,shardKey,normalizeStock,renderPreview,renderShard,validSeoProfileKey,TEXT_ROBOTS,IMAGE_ROBOTS} from '../cloudflare/character-seo/static-stock.mjs'
import {handleStaticSeo} from '../cloudflare/character-seo/static-worker.mjs'
const id='ab123456-1234-1234-1234-123456789abc',path='/character-preview/'+id, image=path+'/profile.webp'
const key='author-characters/profile/owner-1/1700000000000-ab123456-1234-1234-1234-123456789abc.webp'
const row={id,name:'A <&>',profile_key:key}, stock=(items,revision='1')=>({ok:true,shard:'ab',revision,items})
function harness(){
 const objects=new Map(),cached=new Map(),tasks=[];let head=0,get=0,media=0
 const bytes=new Uint8Array(16);bytes.set(new TextEncoder().encode('RIFF'),0);new DataView(bytes.buffer).setUint32(4,8,true);bytes.set(new TextEncoder().encode('WEBPVP8 '),8)
 const put=(items,rev='1')=>objects.set(shardKey('ab'),{body:JSON.stringify(stock(items,rev)),etag:rev})
 put([row]);const profile={size:bytes.length,httpMetadata:{contentType:'image/webp'},arrayBuffer:async()=>bytes.buffer}
 const env={CHARACTER_STATIC_SEO_ENABLED:'true',CHARACTER_SEO_PUBLIC_PROFILE_ENABLED:'true',SEO_PREVIEW_LIMITER:{limit:async()=>({success:true})},SEO_SITEMAP_LIMITER:{limit:async()=>({success:true})},SEO_STOCK:{async head(k){head++;const x=objects.get(k);return x?{etag:x.etag,size:x.body.length}:null},async get(k){get++;const x=objects.get(k);return x?{etag:x.etag,size:x.body.length,text:async()=>x.body}:null}},CHARACTER_MEDIA_BUCKET:{async get(k){media++;assert.equal(k,key);return profile},async head(k){media++;assert.equal(k,key);return profile}}}
 const cache={async match(k){return cached.get(k.url)?.clone()},async put(k,v){cached.set(k.url,v.clone())}}
 const ctx={waitUntil(p){tasks.push(p)}}
 const run=async(p=path,method='GET',headers={'CF-Connecting-IP':'192.0.2.1'})=>{const r=await handleStaticSeo(new Request(SITE+p,{method,headers}),env,ctx,{cache});await Promise.all(tasks.splice(0));return r}
 return {env,run,put,profile,counts:()=>({head,get,media}),cached}
}
test('only profile keys from the private snapshot; never gallery, grant, URL or key in HTML',()=>{
 const result=normalizeStock(stock([{...row,profile_url:'https://secret.example/a',gallery:['SECRET'],private_notes:'SECRET'}]),'ab').items[0]
 assert.deepEqual(result,row);assert.ok(validSeoProfileKey(key));for(const bad of [key.replace('/profile/','/gallery/'),key+'?token=1',key+'\n','https://x.example/'+key,key.replace('author-characters','character-private-temp')])assert.equal(validSeoProfileKey(bad),false)
 const html=renderPreview(result,true);assert.ok(html.includes(image));assert.ok(html.includes('alt="A &lt;&amp;&gt;"'));assert.ok(html.includes(IMAGE_ROBOTS));assert.doesNotMatch(html,/author-characters|SECRET|secret\.example/)
 assert.doesNotMatch(renderPreview(result),/<img/);assert.ok(renderPreview(result).includes(TEXT_ROBOTS))
})
test('sitemap image URLs only for opted-in rows and enabled flag',()=>{
 const x=stock([row]);assert.match(renderShard(x,true),/xmlns:image=/);assert.ok(renderShard(x,true).includes(`<image:loc>${SITE}${image}</image:loc>`));assert.doesNotMatch(renderShard(x,true),/author-characters/);assert.doesNotMatch(renderShard(x),/image:/);assert.doesNotMatch(renderShard(stock([{id,name:'A'}]),true),/image:/)
})
test('guest HTML and image route use only existing R2 stock and media binding',async()=>{
 const h=harness();let r=await h.run();assert.equal(r.status,200);assert.equal(r.headers.get('X-Robots-Tag'),IMAGE_ROBOTS);assert.match(r.headers.get('Content-Security-Policy'),/img-src 'self'/);assert.ok((await r.text()).includes(image));assert.deepEqual(h.counts(),{head:1,get:1,media:0});r=await h.run(image);assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/webp');assert.equal(r.headers.get('Cache-Control'),'private, no-store, max-age=0');assert.equal((await r.arrayBuffer()).byteLength,16);assert.deepEqual(h.counts(),{head:2,get:1,media:1});r=await h.run(image,'HEAD');assert.equal(r.status,200);assert.equal((await r.arrayBuffer()).byteLength,0)
})
test('disabled or missing media binding hides image with no stock reads for image route',async()=>{
 for(const missing of ['flag','binding']){const h=harness();if(missing==='flag')delete h.env.CHARACTER_SEO_PUBLIC_PROFILE_ENABLED;else delete h.env.CHARACTER_MEDIA_BUCKET;assert.equal((await h.run(image)).status,404);assert.deepEqual(h.counts(),{head:0,get:0,media:0});const r=await h.run();assert.equal(r.headers.get('X-Robots-Tag'),TEXT_ROBOTS);assert.doesNotMatch(await r.text(),/<img/)}
})
test('revoked, deleted or malformed profile does not read private media after stock changes',async()=>{
 const h=harness();assert.equal((await h.run(image)).status,200);h.put([{id,name:'A'}],'2');assert.equal((await h.run(image)).status,404);assert.doesNotMatch(await (await h.run()).text(),/<img/);h.put([],'3');assert.equal((await h.run(image)).status,404);h.put([{...row,profile_key:key.replace('/profile/','/gallery/')}],'4');assert.equal((await h.run(image)).status,404);assert.equal(h.counts().media,1)
})
test('bad routes and rate limits stop before storage; invalid WebP rejected',async()=>{
 const h=harness();for(const p of [image+'?x=1',path+'/gallery.webp','/character-preview/__internal_stock_v3/a/b','/character-preview/'+key])assert.equal((await h.run(p)).status,404);assert.equal((await h.run(image,'POST')).status,405);assert.equal((await h.run(image,'GET',{})).status,503);h.env.SEO_PREVIEW_LIMITER.limit=async()=>({success:false});assert.equal((await h.run(image)).status,429);assert.deepEqual(h.counts(),{head:0,get:0,media:0});h.env.SEO_PREVIEW_LIMITER.limit=async()=>({success:true});h.profile.arrayBuffer=async()=>new ArrayBuffer(16);assert.equal((await h.run(image)).status,404)
})

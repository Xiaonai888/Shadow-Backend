import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeStock,renderPreview,renderShard,projectCharacterPreview} from '../cloudflare/character-seo/static-stock.mjs'
const id='ab123456-1234-1234-1234-123456789abc', story_id='cd123456-1234-1234-1234-123456789abc'
const row={id,name:'A <&>',story:'Moon <&>',author:'Author <&>',story_id}
const snap=(items)=>({ok:true,shard:'ab',revision:'1',items})
test('legacy name and story stock remains valid',()=>{
 const legacy={id,name:'A',story:'Moon'};assert.deepEqual(normalizeStock(snap([legacy]),'ab').items,[legacy]);assert.match(renderPreview(legacy),/Story: Moon/);assert.doesNotMatch(renderPreview(legacy),/href="\/story\//)
})
test('new fields are bounded and only approved projection survives',()=>{
 const raw={...row,biography:'SECRET',private_notes:'SECRET',profile_url:'https://secret.example/x',gallery:['SECRET'],grant:'SECRET',relationships:'SECRET',email:'SECRET'}
 assert.deepEqual(normalizeStock(snap([raw]),'ab').items,[row]);const html=renderPreview(raw);assert.doesNotMatch(html,/SECRET|secret\.example|<img|<script/);assert.match(html,/Author: Author &lt;&amp;&gt;/);assert.match(html,/Moon &lt;&amp;&gt;/);assert.ok(html.includes('/story/'+story_id));assert.ok(html.includes('/event/characters/'+id));assert.match(html,/max-image-preview:none/)
})
test('only canonical UUID story links and never link without title',()=>{
 for(const value of ['javascript:alert(1)','../admin','https://evil.test','a'.repeat(36),story_id+'?x=1']) {const r=projectCharacterPreview({...row,story_id:value});assert.equal(r.story_id,undefined);assert.doesNotMatch(renderPreview(r),/href="\/story\//)}
 assert.equal(projectCharacterPreview({...row,story:''}).story_id,undefined)
})
test('text is truncated by code point, normalized and control characters rejected',()=>{
 const r=projectCharacterPreview({...row,author:'😀'.repeat(120),story:'  The\nMoon  '});assert.equal([...r.author].length,100);assert.equal(r.story,'The Moon');assert.equal(projectCharacterPreview({...row,author:'A\u202eB'}).author,undefined);assert.throws(()=>projectCharacterPreview({...row,name:'\u202e'}))
})
test('sitemap contains canonical preview only; removed rows and duplicate IDs are not served',()=>{
 const xml=renderShard(normalizeStock(snap([row]),'ab'));assert.match(xml,/character-preview/);assert.doesNotMatch(xml,/\/story\/|\/event\/characters\/|image:|Author/);assert.doesNotMatch(renderShard(normalizeStock(snap([]),'ab')),new RegExp(id));assert.throws(()=>normalizeStock(snap([row,row]),'ab'))
})

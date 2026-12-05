import test from 'node:test'
import assert from 'node:assert/strict'
import { CHARACTER_SITE_ORIGIN, CHARACTER_SITEMAP_LIMIT, seoEnabled, validSitemapShard, renderCharacterSitemapIndex, renderCharacterSitemapPage } from '../src/services/authorCharacterSeoPolicy.service.js'
const id = 'ab123456-1234-1234-1234-123456789abc'
const row = {id,updated_at:'2026-12-04T10:00:00+07:00'}
const page = (items=[row]) => ({ok:true,items})
const index = shards => ({ok:true,shards})
test('disabled by default, requires explicit true',()=>{assert.equal(seoEnabled({}),false);assert.equal(seoEnabled({AUTHOR_CHARACTER_SEO_ENABLED:'false'}),false);assert.equal(seoEnabled({AUTHOR_CHARACTER_SEO_ENABLED:'true'}),true)})
test('strict shard paths',()=>{for(const s of ['all','00','ab','ff'])assert.equal(validSitemapShard(s),true);for(const s of ['../all','AB','zzz','all.xml','a','abc',null])assert.equal(validSitemapShard(s),false)})
test('small sitemap index canonical URL',()=>assert.match(renderCharacterSitemapIndex(index(['all'])),/https:\/\/www\.shadowerabook\.site\/sitemap-characters-all\.xml/))
test('large sitemap index sorts child prefixes',()=>{const out=renderCharacterSitemapIndex(index(['ff','ab','00']));assert.ok(out.indexOf('-00.xml')<out.indexOf('-ab.xml'));assert.ok(out.indexOf('-ab.xml')<out.indexOf('-ff.xml'))})
test('invalid or duplicated shard list fails closed',()=>{for(const x of [index([]),index(['all','ab']),index(['ab','ab']),index(['../bad']),{ok:false}])assert.throws(()=>renderCharacterSitemapIndex(x))})
test('canonical detail path and UTC lastmod',()=>{const xml=renderCharacterSitemapPage(page(),'ab');assert.ok(xml.includes(`${CHARACTER_SITE_ORIGIN}/event/characters/${id}`));assert.ok(xml.includes('2026-12-04T03:00:00.000Z'));assert.ok(xml.includes('<urlset xmlns='))})
test('extra fields including private notes are never rendered',()=>{const xml=renderCharacterSitemapPage(page([{...row,private_notes:'SECRET_NOTES',profile_url:'https://example.invalid/private.webp',author_id:'PRIVATE_OWNER',name:'<script>bad</script>'}]),'all');for(const x of ['SECRET_NOTES','example.invalid','PRIVATE_OWNER','<script>'])assert.ok(!xml.includes(x))})
test('empty public list is valid XML',()=>{const xml=renderCharacterSitemapPage(page([]),'all');assert.ok(xml.includes('</urlset>'));assert.ok(!xml.includes('<loc>'))})
test('wrong prefix, invalid UUID and duplicated IDs fail closed',()=>{assert.throws(()=>renderCharacterSitemapPage(page(),'ff'));assert.throws(()=>renderCharacterSitemapPage(page([{...row,id:'<x>'}]),'all'));assert.throws(()=>renderCharacterSitemapPage(page([row,row]),'all'))})
test('invalid lastmod rejected',()=>assert.throws(()=>renderCharacterSitemapPage(page([{...row,updated_at:'<bad>'}]),'all')))
test('overflow fails rather than truncates',()=>{assert.throws(()=>renderCharacterSitemapPage({ok:false,code:'CHARACTER_SITEMAP_OVERFLOW'},'all'),{code:'CHARACTER_SITEMAP_OVERFLOW'});assert.throws(()=>renderCharacterSitemapPage(page(Array(CHARACTER_SITEMAP_LIMIT+1).fill(row)),'all'))})
test('RPC failure or missing payload never becomes empty success',()=>{for(const x of [null,{ok:false},{ok:true},{}])assert.throws(()=>renderCharacterSitemapPage(x,'all'))})

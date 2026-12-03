import test from 'node:test'
import assert from 'node:assert/strict'
import { CHARACTER_MEDIA_POLICIES as policies, assertCharacterMediaInput as check, validCharacterObjectKey as valid, characterMediaKind as kind, CHARACTER_STAGED_LIMIT, buildCharacterMediaUrl } from '../src/services/authorCharacterMediaPolicy.service.js'
const p='author_character_profile', g='author_character_gallery'
const id='author-123', key=`author-characters/profile/${id}/1796240000000-12345678-1234-1234-1234-123456789abc.webp`
test('separate categories, no revenue-based quota',()=>{assert.equal(policies[p].trackQuota,undefined); assert.equal(policies[g].maxBytes,512000);assert.equal(policies[p].maxBytes,204800)})
test('exact profile cap',()=>{assert.equal(check(p,'image/webp',204800),'profile');assert.throws(()=>check(p,'image/webp',204801),{code:'CHARACTER_MEDIA_SIZE'})})
test('exact gallery cap',()=>{assert.equal(check(g,'image/webp',512000),'gallery');assert.throws(()=>check(g,'image/webp',512001),{code:'CHARACTER_MEDIA_SIZE'})})
test('reject wrong MIME and invalid sizes',()=>{assert.throws(()=>check(p,'image/png',100),{code:'CHARACTER_MEDIA_TYPE'});for(const n of [0,15,NaN,2.5,'100'])assert.throws(()=>check(p,'image/webp',n),{code:'CHARACTER_MEDIA_SIZE'})})
test('other categories are not intercepted',()=>{assert.equal(kind('author_post_image'),null);assert.equal(check('author_post_image','image/png',100),null);assert.equal(kind('__proto__'),null)})
test('accept exact verified key',()=>assert.equal(valid(key,id,'profile'),true))
test('deny wrong owner or kind',()=>{assert.equal(valid(key,'author-456','profile'),false);assert.equal(valid(key,id,'gallery'),false)})
test('deny malformed path',()=>{for(const k of [key+'?x=1',key.replace('.webp','.png'),key.replace('/1796240000000-','/../1796240000000-'),`author-posts/${id}/x.webp`])assert.equal(valid(k,id,'profile'),false)})

test('staging cap matches media v2 RPC',()=>assert.equal(CHARACTER_STAGED_LIMIT,25))
test('build exact HTTPS URL',()=>assert.equal(buildCharacterMediaUrl('https://cdn.example.com/',key),`https://cdn.example.com/${key}`))
test('deny unsafe public origin',()=>{for(const url of ['http://cdn.example.com','https://a:b@cdn.example.com','https://cdn.example.com/?x=1','https://cdn.example.com/#'])assert.throws(()=>buildCharacterMediaUrl(url,key))})
test('reject invalid timestamp in object key',()=>{assert.equal(valid(key.replace('1796240000000','123'),id,'profile'),false)})

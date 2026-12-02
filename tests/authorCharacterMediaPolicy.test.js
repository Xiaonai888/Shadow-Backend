import test from 'node:test'
import assert from 'node:assert/strict'
import { characterMediaPolicy, validateCharacterMedia, validateCharacterObjectKey, buildCharacterMediaUrl, MAX_STAGED_CHARACTER_IMAGES } from '../src/services/authorCharacterMediaPolicy.service.js'
const owner='abc-123'
const key=`author-characters/profile/${owner}/1796240000000-00000000-0000-4000-8000-000000000001.webp`
const valid={category:'author_character_profile',mime:'image/webp',bytes:204800}
test('profile max 200 KiB',()=>assert.equal(validateCharacterMedia(valid).maxBytes,204800))
test('gallery max 500 KiB',()=>assert.equal(validateCharacterMedia({...valid,category:'author_character_gallery',bytes:512000}).maxBytes,512000))
test('profile exceeds limit',()=>assert.throws(()=>validateCharacterMedia({...valid,bytes:204801}),{statusCode:413}))
test('gallery exceeds limit',()=>assert.throws(()=>validateCharacterMedia({...valid,category:'author_character_gallery',bytes:512001}),{statusCode:413}))
test('reject other mime',()=>assert.throws(()=>validateCharacterMedia({...valid,mime:'image/png'}),{statusCode:415}))
test('reject invalid length',()=>{for(const bytes of [0,15,1.1,NaN,'200'])assert.throws(()=>validateCharacterMedia({...valid,bytes}))})
test('reject inherited categories',()=>{for(const category of ['constructor','__proto__','author_post_image'])assert.equal(characterMediaPolicy(category),null)})
test('validate exact object key',()=>assert.equal(validateCharacterObjectKey(key,owner,'profile'),true))
test('deny different owner, kind, or path traversal',()=>{assert.equal(validateCharacterObjectKey(key,'other','profile'),false);assert.equal(validateCharacterObjectKey(key,owner,'gallery'),false);assert.equal(validateCharacterObjectKey(key.replace('1796','../1796'),owner,'profile'),false)})
test('build exact HTTPS URL',()=>assert.equal(buildCharacterMediaUrl('https://cdn.example.com/',key),`https://cdn.example.com/${key}`))
test('deny unsafe public origin',()=>{for(const url of ['http://cdn.example.com','https://a:b@cdn.example.com','https://cdn.example.com/?x=1'])assert.throws(()=>buildCharacterMediaUrl(url,key))})
test('staging cap is 25',()=>assert.equal(MAX_STAGED_CHARACTER_IMAGES,25))

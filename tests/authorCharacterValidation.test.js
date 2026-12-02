import { test } from 'node:test'
import assert from 'node:assert/strict'
import { characterInput, characterUuid } from '../src/services/authorCharacterValidation.service.js'
const base={name:' Luna ',profile_url:'https://example.com/profile.webp',gallery_urls:[],visibility:'private'}
test('valid profile; fields normalized and owner injection discarded',()=>{const p=characterInput({...base,author_id:'forged'});assert.equal(p.name,'Luna');assert.equal(p.author_id,undefined)})
test('four gallery images allowed',()=>assert.equal(characterInput({...base,gallery_urls:[1,2,3,4].map(n=>`https://example.com/${n}.webp`)}).gallery_urls.length,4))
test('fifth gallery rejected',()=>assert.throws(()=>characterInput({...base,gallery_urls:[1,2,3,4,5].map(n=>`https://example.com/${n}.webp`)})))
test('duplicate image rejected',()=>assert.throws(()=>characterInput({...base,gallery_urls:[base.profile_url]})))
test('unsafe url rejected',()=>assert.throws(()=>characterInput({...base,profile_url:'javascript:alert(1)'})))
test('empty name rejected',()=>assert.throws(()=>characterInput({...base,name:' '})))
test('field bounds enforced',()=>assert.throws(()=>characterInput({...base,biography:'a'.repeat(3001)})))
test('visibility enforced',()=>assert.throws(()=>characterInput({...base,visibility:'all'})))
test('valid and invalid UUID',()=>{assert.equal(characterUuid('12345678-1234-4234-8234-123456789012'),'12345678-1234-4234-8234-123456789012');assert.throws(()=>characterUuid('bad'))})

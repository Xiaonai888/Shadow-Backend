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
const limits={name:200,nickname:150,gender:100,age:100,role:200,birthday:100,height:100,occupation:200,personality:5000,biography:10000,relationships:3000,private_notes:5000}
for(const [key,max] of Object.entries(limits))test(`${key}: accepts ${max}, rejects ${max+1}`,()=>{assert.equal(characterInput({...base,[key]:'a'.repeat(max)})[key].length,max);assert.throws(()=>characterInput({...base,[key]:'a'.repeat(max+1)}),{code:'CHARACTER_INVALID_PAYLOAD'})})
test('Unicode code-point count, including supplementary characters',()=>{const value='😀'.repeat(5000);assert.equal(characterInput({...base,personality:value}).personality,value);assert.throws(()=>characterInput({...base,personality:value+'😀'}),{code:'CHARACTER_INVALID_PAYLOAD'})})
test('visibility enforced',()=>assert.throws(()=>characterInput({...base,visibility:'all'})))
test('valid and invalid UUID',()=>{assert.equal(characterUuid('12345678-1234-4234-8234-123456789012'),'12345678-1234-4234-8234-123456789012');assert.throws(()=>characterUuid('bad'))})

import test from 'node:test'
import assert from 'node:assert/strict'
import { uploadSpec,validateUploadClaims,validateGrantRefs,authorizeGrantRows } from '../src/services/authorCharacterPrivateUploadPolicy.service.js'
const author='author_1',owner='reader_1',file='1700000000000-ab123456-1234-1234-1234-123456789abc.webp'
const key=`author-characters/profile/${author}/${file}`,ref=`https://character-media.invalid/${key}`
const claim={v:1,owner,authorId:author,kind:'profile',size:204800,tempKey:key.replace('author-characters/','character-private-temp/')}
const row={url:ref,author_id:author,object_key:key,kind:'profile',state:'attached'}
const spec=(kind,file_size,mime_type='image/webp')=>({kind,file_size,mime_type})
test('profile and gallery size boundaries',()=>{assert.deepEqual(uploadSpec(spec('profile',204800)),{kind:'profile',size:204800});assert.deepEqual(uploadSpec(spec('gallery',512000)),{kind:'gallery',size:512000})})
test('reject invalid size and type',()=>{for(const x of [spec('profile',204801),spec('gallery',512001),spec('profile',15),spec('profile','16'),spec('profile',16,'image/png'),spec('other',16)])assert.throws(()=>uploadSpec(x))})
test('valid token claims',()=>assert.deepEqual(validateUploadClaims(claim,owner,author),{kind:'profile',size:204800,tempKey:claim.tempKey}))
test('reject wrong account and author',()=>{assert.throws(()=>validateUploadClaims(claim,'other',author));assert.throws(()=>validateUploadClaims(claim,owner,'other'));assert.throws(()=>validateUploadClaims({...claim,v:2},owner,author))})
test('reject path swaps and traversal',()=>{for(const tempKey of [key,claim.tempKey.replace('/profile/','/gallery/'),claim.tempKey.replace(author,'other'),claim.tempKey.replace(file,'../x.webp')])assert.throws(()=>validateUploadClaims({...claim,tempKey},owner,author))})
test('reject malformed reference arrays',()=>{for(const refs of [[],[ref,ref],Array(6).fill(ref),['http://test'],[null],null])assert.throws(()=>validateGrantRefs(refs))})
test('only owned staged and attached rows',()=>{assert.deepEqual(authorizeGrantRows([ref],[row],author),[row]);assert.equal(authorizeGrantRows([ref],[{...row,state:'staged'}],author).length,1)})
test('reject missing/retired/unowned/mismatched rows',()=>{for(const rows of [[],[{...row,state:'retired'}],[{...row,author_id:'other'}],[{...row,object_key:key.replace(author,'other')}],[{...row,kind:'gallery'}],[{...row,url:ref+'x'}]])assert.throws(()=>authorizeGrantRows([ref],rows,author))})

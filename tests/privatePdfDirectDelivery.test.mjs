import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPrivatePdfDownloadGrant, privatePdfDirectDownloadEnabled } from '../src/services/privatePdfDirectDelivery.service.js'
const now = Date.parse('2026-12-15T12:00:00.123Z')
const env = { SHADOW_PDF_DIRECT_DOWNLOAD_ENABLED: 'true' }
const product = { pdf_is_private: true, author_page_id: 'author1', pdf_storage_key: 'author-private-pdfs/author1/book.pdf', access_rule: 'Download and read online', pdf_version: 3 }
const calls = []
const sign = async (key, options) => { calls.push({ key, ...options }); return `https://${'a'.repeat(32)}.r2.cloudflarestorage.com/shadow-private-pdfs/${key}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=${options.expiresIn}&X-Amz-Signature=${'b'.repeat(64)}` }
const grant = (changes={}, options={}) => createPrivatePdfDownloadGrant({...product,...changes},{env,now,sign,...options})
test('disabled by default; no signing',async()=>{assert.equal(privatePdfDirectDownloadEnabled({}),false);await assert.rejects(grant({}, {env:{},sign:()=>assert.fail('sign')}),{code:'PDF_DIRECT_CONFIG_INVALID'})})
test('signed GET uses existing object, exact version and 120-second cap',async()=>{const r=await grant();assert.equal(r.delivery,'r2_presigned');assert.equal(r.pdf_version,3);assert.equal(r.download_token,undefined);assert.equal(calls.at(-1).key,product.pdf_storage_key);assert.equal(calls.at(-1).expiresIn,120);assert.equal(Date.parse(r.expires_at),Math.floor(now/1000)*1000+120000)})
test('download-only product permitted',async()=>{assert.equal((await grant({access_rule:'Download after payment'})).ok,true)})
test('read-only denied before signing',async()=>{await assert.rejects(grant({access_rule:'Read online only'},{sign:()=>assert.fail('sign')}),{statusCode:403})})
test('public PDF denied',async()=>{await assert.rejects(grant({pdf_is_private:false}),{statusCode:403})})
test('wrong author denied',async()=>{await assert.rejects(grant({author_page_id:'author2'}),{statusCode:403})})
test('empty object path denied',async()=>{await assert.rejects(grant({pdf_storage_key:'author-private-pdfs/author1/'}),{statusCode:403})})
test('protection deadline caps signature to whole seconds',async()=>{const end=now+2150;const r=await grant({pdf_removed_at:'2026-09-15',protection_expires_at:new Date(end).toISOString()});assert.ok(Date.parse(r.expires_at)<=end);assert.equal(calls.at(-1).expiresIn,2)})
test('expired and subsecond protection denied',async()=>{for(const end of [now-1,now+10])await assert.rejects(grant({pdf_removed_at:'2026-09-15',protection_expires_at:new Date(end).toISOString()},{sign:()=>assert.fail('sign')}),{statusCode:410})})
test('invalid signer output and failures do not leak signed URLs',async()=>{for(const signer of [async()=>{throw Error('secret')},async()=> 'https://evil.example/pdf'])await assert.rejects(grant({}, {sign:signer}),{code:'PDF_DIRECT_CONFIG_INVALID'})})

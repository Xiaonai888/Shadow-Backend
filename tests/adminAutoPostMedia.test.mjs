import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminAutoPostMediaVerifier,ADMIN_AUTO_POST_MEDIA_CATEGORY} from '../src/services/adminAutoPost/media.service.js'
const actorId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',requestId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',origin='https://media.example.test'
const first='cccccccc-cccc-4ccc-8ccc-cccccccccccc',second='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const key=id=>`admin-auto-post/${actorId}/${requestId}/1000-${id}.png`
const proof='signed-proof-example-01',proof2='signed-proof-example-02'
function fixture({verify,head,publicOrigin=origin}={}){
  const calls=[]
  const verifier=createAdminAutoPostMediaVerifier({publicOrigin,verifyFeature:verify||((req,category,target)=>{
    assert.equal(req.admin.admin_id,actorId);assert.equal(category,ADMIN_AUTO_POST_MEDIA_CATEGORY);assert.equal(target,requestId)
    const k=key(req.body.feature_proof===proof?first:second);return {key:k,url:`${origin}/${k}`}
  }),head:async k=>{calls.push(k);return head?head(k):{size:200,mime:'image/png',etag:'"test"'}}})
  return {calls,run:(proofs=[proof],extra={})=>verifier({actorId,requestId,proofs,...extra})}
}
test('verified media preserves order and returns only trusted key and URL',async()=>{const f=fixture();assert.deepEqual(await f.run([proof2,proof]),[second,first].map(id=>({key:key(id),url:`${origin}/${key(id)}`})));assert.equal(f.calls.length,2)})
test('empty media does not access R2',async()=>{const f=fixture();assert.deepEqual(await f.run([]),[]);assert.equal(f.calls.length,0)})
test('reject duplicate proofs before HEAD',async()=>{const f=fixture();await assert.rejects(f.run([proof,proof]),{code:'AAP_INVALID_MEDIA'});assert.equal(f.calls.length,0)})
test('reject more than five proofs',async()=>{const f=fixture();await assert.rejects(f.run(Array.from({length:6},(_,i)=>proof+i)),{code:'AAP_INVALID_MEDIA'});assert.equal(f.calls.length,0)})
test('reject incorrect request or owner key prefix',async()=>{const f=fixture({verify:()=>({key:key(first).replace(requestId,second),url:`${origin}/${key(first).replace(requestId,second)}`})});await assert.rejects(f.run(),{code:'AAP_INVALID_MEDIA'});assert.equal(f.calls.length,0)})
test('reject untrusted origin or key path',async()=>{for(const k of [key(first),key(first).replace('/1000','/../1000')]){const f=fixture({verify:()=>({key:k,url:`https://untrusted.example/${k}`})});await assert.rejects(f.run(),{code:'AAP_INVALID_MEDIA'});assert.equal(f.calls.length,0)}})
test('reject repeated object from distinct proofs',async()=>{const f=fixture({verify:()=>({key:key(first),url:`${origin}/${key(first)}`})});await assert.rejects(f.run([proof,proof2]),{code:'AAP_INVALID_MEDIA'});assert.equal(f.calls.length,0)})
test('reject invalid/expired proof',async()=>{const f=fixture({verify:()=>{throw Object.assign(new Error('expired'),{statusCode:400})}});await assert.rejects(f.run(),{code:'AAP_INVALID_MEDIA'})})
test('reject proof of another admin',async()=>{const f=fixture({verify:()=>{throw Object.assign(new Error('wrong owner'),{statusCode:403})}});await assert.rejects(f.run(),{code:'AAP_MEDIA_OWNER_MISMATCH'})})
test('reject missing object',async()=>{const f=fixture({head:()=>{throw Object.assign(new Error('missing'),{status:404})}});await assert.rejects(f.run(),{code:'AAP_MEDIA_NOT_FOUND'})})
test('reject oversized object, incorrect MIME and missing ETag',async()=>{for(const stored of [{size:2097153,mime:'image/png',etag:'x'},{size:20,mime:'text/html',etag:'x'},{size:20,mime:'image/png',etag:''}])await assert.rejects(fixture({head:()=>stored}).run(),{code:'AAP_INVALID_MEDIA'})})
test('reject storage failure without exposing internal message',async()=>{const f=fixture({head:()=>{throw new Error('internal details')}});await assert.rejects(f.run(),{code:'AAP_MEDIA_UNAVAILABLE',message:'AAP_MEDIA_UNAVAILABLE'})})
test('reject public storage URL containing a path',async()=>{await assert.rejects(fixture({publicOrigin:origin+'/prefix'}).run(),{code:'AAP_MEDIA_UNAVAILABLE'})})

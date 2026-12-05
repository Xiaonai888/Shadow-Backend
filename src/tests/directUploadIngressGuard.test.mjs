import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyDirectUploadIngress as classify, directUploadIngressGuard as guard, getDirectUploadIngressSnapshot as snapshot } from '../middleware/directUploadIngressGuard.middleware.js'

const req = (method, originalUrl, type, extra = {}) => ({ method, originalUrl, headers: { ...(type ? { 'content-type': type } : {}), ...extra } })
const multipart = 'multipart/form-data; boundary=test'
const metadata = [
  ['POST','/api/slides'], ['PUT','/api/slides/42'],
  ['PUT','/api/advertisements/admin/opening'],
  ['POST','/api/advertisements/admin/opening-rotation/items'],
  ['PUT','/api/advertisements/admin/opening-rotation/items/42'],
  ['POST','/api/advertisements/admin/rotation/me/items'],
  ['PUT','/api/advertisements/admin/rotation/me/items/42'],
  ['PUT','/api/shadow-mall/admin/promotion'],
  ['POST','/api/shadow-mall/admin/promotions'],
  ['PUT','/api/shadow-mall/admin/promotions/42'],
  ['POST','/api/shadow-mall/admin/publishers'],
  ['PUT','/api/shadow-mall/admin/publishers/42'],
  ['POST','/api/shadow-mall/products'],
  ['PUT','/api/shadow-mall/products/42'],
]
for (const [method,path] of metadata) test(`metadata: ${method} ${path}`, () => {
  assert.equal(classify(req(method,path,multipart,{'content-length':'4096'})),null)
  assert.equal(classify(req(method,path.toUpperCase()+'/?v=1',multipart)),null)
  assert.equal(classify(req(method,path,'image/jpeg')),'unsupportedContentType')
})
for (const path of [
  '/api/story-media/upload-image','/api/story-media/upload-manga-page-v2',
  '/api/author-stories/me','/api/reader-stories/me','/api/fast/upload-thumbnail',
  '/api/admin/chat-story-gallery/upload','/api/admin/sticker-library/folders/1/cover',
  '/api/author-store/me/pdfs/upload-private','/api/payment-receipts/begin',
  '/api/media-direct/user/init','/api/admin/apps/qr-barcode/profile',
  '/api/slides/1/extra','/api/slides-other','/api/unknown',
]) test(`multipart denied: ${path}`,()=>assert.equal(classify(req('POST',path,multipart)),'multipartRouteDenied'))
for (const type of ['image/png','video/mp4','audio/mpeg','application/pdf','application/octet-stream','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','multipart/mixed','text/csv','application/x-unknown']) test(`raw denied: ${type}`,()=>assert.equal(classify(req('PUT','/api/media-direct/user/init',type)),'unsupportedContentType'))
for (const [method,path,type] of [
  ['POST','/api/media-direct/user/init','application/json; charset=utf-8'],
  ['POST','/api/media-direct/user/finalize','APPLICATION/JSON'],
  ['POST','/api/payment-receipts/begin','application/json'],
  ['POST','/api/payment-receipts/finish','application/json'],
  ['POST','/api/author-store/me/pdfs/upload-private/finalize','application/json'],
  ['POST','/api/purchase/aba/callback','application/x-www-form-urlencoded'],
  ['POST','/api/author-store/telegram/webhook','application/json'],
  ['PATCH','/api/fast/videos/1','application/json'],
  ['POST','/api/story-media/manga-direct/init','application/json'],
  ['POST','/api/story-media/cleanup-manga-page-v2','application/json'],
  ['POST','/api/reader-stories/me/repost','application/json'],
  ['POST','/api/other','application/vnd.shadow+json'],
  ['POST','/api/other','text/plain'],
  ['POST','/api/other','text/xml'],
  ['DELETE','/api/other',null],
  ['GET','/api/public/stories',null],
  ['OPTIONS','/api/slides',null],
  ['POST','/health','application/octet-stream'],
]) test(`compatible: ${method} ${path} ${type}`,()=>assert.equal(classify(req(method,path,type)),null))
test('exact method and route allowlist',()=>{
  assert.equal(classify(req('PATCH','/api/slides/1',multipart)),'multipartRouteDenied')
  assert.equal(classify(req('POST','/api/slides/1',multipart)),'multipartRouteDenied')
  assert.equal(classify(req('POST','/api/slides/../unknown',multipart)),'multipartRouteDenied')
})
test('metadata declared-size boundary and invalid lengths',()=>{
  assert.equal(classify(req('POST','/api/slides',multipart,{'content-length':String(512*1024)})),null)
  for(const value of [String(512*1024+1),'99999999999999999999999999','invalid']) assert.equal(classify(req('POST','/api/slides',multipart,{'content-length':value})),'metadataTooLarge')
  assert.equal(classify(req('POST','/api/slides',multipart,{'transfer-encoding':'chunked'})),null)
})
test('missing content type only rejects declared body',()=>{
  assert.equal(classify(req('POST','/api/other',null,{'content-length':'0'})),null)
  assert.equal(classify(req('POST','/api/other',null,{'content-length':'8'})),'missingContentType')
  assert.equal(classify(req('POST','/api/other',null,{'transfer-encoding':'chunked'})),'missingContentType')
})
test('middleware rejects before next; counters and response contain no payload',()=>{
  const before=snapshot(); let next=0; let response={};
  const res={set(k,v){response[k]=v;return this},status(n){response.status=n;return this},json(b){response.body=b;return this}}
  const request=req('POST','/api/payment-receipts/begin','image/png')
  Object.defineProperty(request,'body',{get(){throw Error('must not read body')}})
  guard(request,res,()=>next++); assert.equal(next,0); assert.equal(response.status,415); assert.equal(response.body.code,'LEGACY_MEDIA_UPLOAD_DISABLED'); assert.equal(response['Cache-Control'],'no-store')
  guard(req('POST','/api/slides',multipart,{'content-length':'600000'}),res,()=>next++); assert.equal(response.status,413)
  guard(req('POST','/api/media-direct/user/init','application/json'),res,()=>next++); assert.equal(next,1)
  const after=snapshot(); assert.equal(after.rejectedRequests-before.rejectedRequests,2); assert.equal(after.unsupportedContentType-before.unsupportedContentType,1); assert.equal(after.metadataTooLarge-before.metadataTooLarge,1)
  after.rejectedRequests=999; assert.notEqual(snapshot().rejectedRequests,999)
})

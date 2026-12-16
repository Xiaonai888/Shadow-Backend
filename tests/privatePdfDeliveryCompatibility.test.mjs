import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'

// Run the actual controller body with explicit fake dependencies. No network,
// Supabase credentials, real purchases or storage access are needed.
const source = readFileSync(new URL('../src/controllers/authorStoreOfflinePdf.controller.js', import.meta.url), 'utf8')
const controller = source.replace(/^import .*$/gm, '').replace(/^export async function /gm, 'async function ')
const product = { pdf_is_private: true, author_page_id: 'a', pdf_storage_key: 'author-private-pdfs/a/book.pdf', access_rule: 'Download and read online', pdf_version: 3 }
function fixture({ enabled = true, access = { product }, mode = 'download', delivery, user = {user_id:'reader'} } = {}) {
  const calls = { verify:0, sign:0, storage:0, pipe:0 }
  const res = new EventEmitter()
  res.headers = {}; res.code = 200
  res.set = (name,value) => { res.headers[name] = value; return res }
  res.status = code => { res.code = code; return res }
  res.json = value => { res.result = value; return res }
  res.destroy = error => { throw error }
  const context = {
    supabase:{}, console:{error(){}},
    verifyPurchasedPdf: async () => { calls.verify++; return access },
    getPrivatePdfFromR2: async () => { calls.storage++; const Body = new EventEmitter(); Body.pipe = () => {calls.pipe++}; return {Body,ContentLength:8} },
    setPurchasedPdfVersionHeader: (response,version) => response.set('X-Shadow-Pdf-Version',String(version)),
    privatePdfDirectDownloadEnabled: () => enabled,
    createPrivatePdfDownloadGrant: async () => { calls.sign++; return {ok:true,delivery:'r2_presigned'} },
  }
  const fn = runInNewContext(controller+'\ngetMyAuthorStorePurchasedPdf',context)
  return {calls,res,run:()=>fn({user,params:{productId:'pdf'},query:{mode,delivery}},res)}
}
test('new opt-in returns presigned grant after ownership check without streaming',async()=>{
  const f=fixture({delivery:'presigned'});await f.run();assert.equal(f.res.result.delivery,'r2_presigned');assert.deepEqual(f.calls,{verify:1,sign:1,storage:0,pipe:0})
})
test('cached direct clients and unversioned clients receive legacy binary response',async()=>{
  for(const delivery of ['direct',undefined,'unknown',['presigned']]){const f=fixture({delivery});await f.run();assert.equal(f.res.headers['Content-Type'],'application/pdf');assert.equal(f.res.headers['X-Shadow-Pdf-Version'],'3');assert.deepEqual(f.calls,{verify:1,sign:0,storage:1,pipe:1})}
})
test('flag off and online read retain legacy stream',async()=>{
  for(const options of [{enabled:false},{mode:'read'}]){const f=fixture({...options,delivery:'presigned'});await f.run();assert.equal(f.calls.sign,0);assert.equal(f.calls.pipe,1)}
})
test('no grant or stream for unauthorized, expired or read-only purchase',async()=>{
  for(const [options,status] of [[{user:null},401],[{access:{status:403}},403],[{access:{status:410}},410],[{access:{product:{...product,access_rule:'Read online only'}}},403]]){const f=fixture({...options,delivery:'presigned'});await f.run();assert.equal(f.res.code,status);assert.equal(f.calls.sign,0);assert.equal(f.calls.storage,0)}
})

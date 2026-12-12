import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProtectedAuthorStoreDeleteHandler } from '../src/controllers/authorStorePdfProtectionDelete.controller.js'
import { assertUnreferencedPrivatePdfKey,isAuthorPrivatePdfKey } from '../src/services/authorStorePdfProtectionStorageGuard.service.js'
const user='11111111-1111-4111-8111-111111111111',page='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333'
const removed='2026-12-12T00:00:00Z',expires=new Date(Date.parse(removed)+90*86400000).toISOString()
const key=`author-private-pdfs/${page}/test.pdf`
function db(result,{rpcError=null,book={id},refs=[]}={}) {
 const calls=[]
 return {calls,rpc:async(name,args)=>{calls.push(['rpc',name,args]);return {data:result,error:rpcError}},from(table){calls.push(['from',table]);return {select(){return this},eq(k,v){calls.push(['eq',k,v]);return this},delete(){calls.push(['delete']);return this},limit(){return Promise.resolve({data:refs})},maybeSingle:async()=>({data:table==='author_pages'?{id:page}:book})}}}
}
function res(){return {set(){return this},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}}}
async function call(database,req={user:{user_id:user},params:{productId:id}}){const response=res();await createProtectedAuthorStoreDeleteHandler(database,{logger:{error(){}}})(req,response);return response}
test('retired PDF uses single guarded retirement RPC and never hard deletes',async()=>{const d=db({ok:true,product_id:id,pdf_removed_at:removed,protection_expires_at:expires});const r=await call(d);assert.equal(r.statusCode,200);assert.equal(r.body.protection_expires_at,expires);assert.equal(d.calls.filter(x=>x[0]==='rpc').length,1);assert.equal(d.calls.some(x=>x[0]==='delete'),false);assert.deepEqual(d.calls.find(x=>x[0]==='rpc')[2],{p_product_id:id,p_author_page_id:page,p_user_id:user})})
test('repeat delete retains original deadline',async()=>{const r=await call(db({ok:true,already_removed:true,product_id:id,pdf_removed_at:removed,protection_expires_at:expires}));assert.equal(r.body.already_removed,true);assert.equal(r.body.protection_expires_at,expires)})
test('legacy PDF is not removed until migrated',async()=>{const d=db({ok:false,code:'PDF_PRIVATE_MIGRATION_REQUIRED'});const r=await call(d);assert.equal(r.statusCode,409);assert.ok(!d.calls.some(x=>x[0]==='delete'))})
test('book deletion remains owner-scoped and type constrained',async()=>{const d=db({ok:false,code:'NOT_PDF'});const r=await call(d);assert.equal(r.statusCode,200);assert.ok(d.calls.some(x=>x[0]==='delete'));assert.ok(d.calls.some(x=>x[1]==='product_type'&&x[2]==='book'))})
test('RPC failure does not fall back to deletion or expose errors',async()=>{const d=db(null,{rpcError:new Error('secret SQL')});const r=await call(d);assert.equal(r.statusCode,500);assert.ok(!d.calls.some(x=>x[0]==='delete'));assert.ok(!JSON.stringify(r.body).includes('secret'))})
test('no login / invalid ID causes no DB queries',async()=>{const d=db(null);assert.equal((await call(d,{params:{productId:id}})).statusCode,401);assert.equal((await call(d,{user:{id:user},params:{productId:'bad'}})).statusCode,400);assert.equal(d.calls.length,0)})
test('bad retirement dates and unknown result fail closed',async()=>{for(const result of [{ok:true,product_id:id,pdf_removed_at:removed,protection_expires_at:removed},{ok:false,code:'UNKNOWN'}]){const d=db(result);assert.equal((await call(d)).statusCode,500);assert.ok(!d.calls.some(x=>x[0]==='delete'))}})
test('storage guard blocks any existing product reference',async()=>{await assert.rejects(assertUnreferencedPrivatePdfKey(db(null,{refs:[{id}]}),key),{code:'PDF_STORAGE_REFERENCED'});assert.equal(await assertUnreferencedPrivatePdfKey(db(null),key),true)})
test('invalid storage keys and DB errors fail closed',async()=>{for(const k of ['other/file.pdf',`author-private-pdfs/${page}/../x.pdf`,`author-private-pdfs/${page}/a\\b`, `author-private-pdfs/${page}//x`]){assert.equal(isAuthorPrivatePdfKey(k),false);await assert.rejects(assertUnreferencedPrivatePdfKey(db(null),k),{code:'PDF_STORAGE_KEY_INVALID'})}await assert.rejects(assertUnreferencedPrivatePdfKey({from(){throw new Error('DB unavailable')}},key),/DB unavailable/)})

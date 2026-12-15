import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
// Load the real controller with its database dependency replaced by a stub. No production data.
const source = read('src/controllers/adminWithdrawalPaymentDetails.controller.js')
const mod = await import('data:text/javascript;base64,' + Buffer.from(source.replace("import { supabase } from '../config/supabase.js'", 'const supabase = null')).toString('base64'))
const ID='a1234567-1234-1234-1234-123456789abc', OTHER='b1234567-1234-1234-1234-123456789abc'
const TABLE='admin_withdrawal_payment_details'
function fakeDb(kind='story',status='paid') {
  const row = { id:ID,status,transfer_reference:'BANK1234',paid_transaction_id:'BANK1234',admin_note:kind==='story'?JSON.stringify({admin_note:'Original',accounting:'preserve'}):'Original',deleted_at:null,amount_usd:15.40 }
  const state={ row, metadata:null, writes:[], missing:false, conflict:false }
  return {state,from(table){
    let action='select',payload,filters={}
    const chain={select(){return chain},eq(k,v){filters[k]=v;return chain},is(k,v){filters[k]=v;return chain},insert(v){action='insert';payload=v;return chain},update(v){action='update';payload=v;return chain},async maybeSingle(){
      if(table===TABLE){
        if(state.missing)return {error:{code:'42P01'}}
        if(action==='select')return {data:state.metadata && Object.entries(filters).every(([k,v])=>state.metadata[k]===v)?{...state.metadata}:null}
        state.writes.push({table,action,payload})
        if(state.conflict)return {data:null,error:action==='insert'?{code:'23505'}:null}
        if(action==='insert'){if(state.metadata)return {error:{code:'23505'}};state.metadata={...payload}}
        else if(state.metadata && Object.entries(filters).every(([k,v])=>state.metadata[k]===v))state.metadata={...state.metadata,...payload}
        else return {data:null}
        return {data:{...state.metadata}}
      }
      assert.equal(table,kind==='story'?'author_payouts':'author_store_withdrawal_requests')
      assert.equal(action,'select','Settlement row must never be written by metadata handlers')
      return {data:Object.entries(filters).every(([k,v])=>row[k]===v)?{...row}:null}
    }};return chain
  }}
}
const request=(kind='story',body)=>({params:{kind,id:ID},admin:{role:'owner',admin_id:'owner-1'},storyPayoutPageAccess:{owner:'owner-1',expiresAt:Date.now()+60000},body})
const response=()=>({code:200,body:null,headers:{},set(k,v){this.headers[k]=v;return this},status(c){this.code=c;return this},json(body){this.body=body;return this}})
const input=(reference='',note='',revision=null)=>({bank_reference:reference,note,expected_revision:revision})
for(const kind of ['story','store']){
  test(`${kind}: blank recording uses stable internal reference; real reference unchanged`,async()=>{
    const db=fakeDb(kind)
    const ref=await mod.resolveRecordedWithdrawalReference(kind,ID,'',db)
    assert.equal(ref,mod.internalWithdrawalReference(ID));assert.equal(await mod.resolveRecordedWithdrawalReference(kind,ID,' ',db),ref)
    assert.notEqual(await mod.resolveRecordedWithdrawalReference(kind,OTHER,'',db),ref)
    assert.equal(await mod.resolveRecordedWithdrawalReference(kind,ID,' BANK1234 ',db),'BANK1234')
    assert.equal(mod.displayWithdrawalReference(ID,ref),'');assert.equal(mod.displayWithdrawalReference(OTHER,ref),ref)
    assert.equal(db.state.writes.length,0)
  })
  test(`${kind}: paid reference and note editable without changing settlement`,async()=>{
    const db=fakeDb(kind), h=mod.createWithdrawalPaymentDetailsHandlers(db), before=structuredClone(db.state.row)
    let res=response();await h.get(request(kind),res);assert.equal(res.body.bank_reference,'BANK1234');assert.equal(res.body.note,'Original');assert.equal(res.body.revision,null)
    res=response();await h.save(request(kind,input('NEW1234','New note')),res);assert.equal(res.code,200);assert.equal(res.body.bank_reference,'NEW1234');assert.equal(res.body.note,'New note');const revision=res.body.revision
    assert.deepEqual(db.state.row,before)
    res=response();await h.save(request(kind,input('','',revision)),res);assert.equal(res.code,200);assert.equal(res.body.bank_reference,'');assert.equal(res.body.note,'');assert.notEqual(res.body.revision,revision)
    res=response();await h.get(request(kind),res);assert.equal(res.body.bank_reference,'');assert.equal(res.body.note,'');assert.deepEqual(db.state.row,before)
    assert.ok(db.state.writes.every(w=>w.table===TABLE))
  })
  test(`${kind}: pending can discover capability but cannot edit paid metadata`,async()=>{
    const db=fakeDb(kind,kind==='story'?'scheduled':'approved'), h=mod.createWithdrawalPaymentDetailsHandlers(db)
    let res=response();await h.get(request(kind),res);assert.deepEqual(res.body,{ok:true,optional_reference_ready:true,editable:false})
    res=response();await h.save(request(kind,input()),res);assert.equal(res.code,409);assert.equal(db.state.writes.length,0)
  })
  test(`${kind}: missing migration fails closed for blank; nonblank remains available`,async()=>{
    const db=fakeDb(kind);db.state.missing=true
    await assert.rejects(mod.resolveRecordedWithdrawalReference(kind,ID,'',db))
    assert.equal(await mod.resolveRecordedWithdrawalReference(kind,ID,'BANK1234',db),'BANK1234')
    const res=response();await mod.createWithdrawalPaymentDetailsHandlers(db).get(request(kind),res);assert.equal(res.code,503)
  })
}
test('reject malformed references and reserved internal namespace',async()=>{
  for(const ref of ['123','X'.repeat(121),mod.internalWithdrawalReference(ID),123,{}]) await assert.rejects(mod.resolveRecordedWithdrawalReference('story',ID,ref,fakeDb()))
})
test('metadata edits reject owner/session mismatch, missing/expired grant and body forgery',async()=>{
  const db=fakeDb(), h=mod.createWithdrawalPaymentDetailsHandlers(db)
  for(const edit of [{admin:{role:'admin',admin_id:'owner-1'}},{storyPayoutPageAccess:undefined},{storyPayoutPageAccess:{owner:'other',expiresAt:Date.now()+60000}},{storyPayoutPageAccess:{owner:'owner-1',expiresAt:1}}]){
    const req={...request('story',input()),...edit},res=response();await h.save(req,res);assert.equal(res.code,403)
  }
  assert.equal(db.state.writes.length,0)
})
test('metadata edits reject extra accounting fields and invalid notes',async()=>{
  const db=fakeDb(),h=mod.createWithdrawalPaymentDetailsHandlers(db)
  for(const body of [{...input(),status:'paid'},{...input(),amount_usd:999},input('BANK1234','x'.repeat(501)),input('BANK1234','', 'not-a-uuid')]){const res=response();await h.save(request('story',body),res);assert.equal(res.code,400)}
  assert.equal(db.state.writes.length,0)
})
test('stale edit and concurrent insert/update fail without overwriting',async()=>{
  const db=fakeDb(),h=mod.createWithdrawalPaymentDetailsHandlers(db);let res=response();await h.save(request('story',input('A123','First')),res);const revision=res.body.revision
  res=response();await h.save(request('story',input('B123','Stale')),res);assert.equal(res.code,409);assert.equal(db.state.metadata.bank_reference,'A123')
  db.state.conflict=true;res=response();await h.save(request('story',input('B123','Conflict',revision)),res);assert.equal(res.code,409);assert.equal(db.state.metadata.bank_reference,'A123')
})
test('both routes are protected by admin and shared passkey grant',()=>{
  const routes=read('src/routes/adminIncome.routes.js')
  for(const [method,handler] of [['get','getAdminWithdrawalPaymentDetails'],['post','saveAdminWithdrawalPaymentDetails']]) assert.ok(routes.includes(`router.${method}('/payouts/:id/payment-details/:kind', adminIncomePreAuthLimit, requireAdmin, adminIncomePostAuthLimit, requireStoryPayoutPageV2, ${handler})`))
})
test('existing settlement and receipt identity checks remain intact',()=>{
  const story=read('src/controllers/adminStoryPayoutV2.controller.js'),store=read('src/controllers/adminAuthorStoreWithdrawalWorkflow.controller.js')
  assert.match(story,/resolveRecordedWithdrawalReference\('story',id,req.body\?\.transfer_reference\)/)
  assert.match(story,/transfer_reference:current.transfer_reference/)
  assert.match(story,/p.transfer_reference!==ref\|\|!p.receipt_path\|\|p.receipt_path!==path/)
  assert.match(store,/resolveRecordedWithdrawalReference\('store', id, req.body\?\.transfer_reference\)/)
  assert.match(store,/paid_transaction_id: reference/)
  assert.match(store,/\.eq\('paid_transaction_id', row.paid_transaction_id\)/)
})

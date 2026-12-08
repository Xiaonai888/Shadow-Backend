import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerCatalogRpc} from '../services/sellerCatalogRpc.service.js'
import {createSellerReadRouters,createSellerWriteGuard} from '../routes/sellerMount.routes.js'
const uid='00000000-0000-4000-8000-000000000001', sid='00000000-0000-4000-8000-000000000002', cid='00000000-0000-4000-8000-000000000003'
const origin='https://shadowerabook.site', now='2026-12-06T00:00:00Z'
const store={id:sid,slug:'moonbooks',name:'Moon',bio:'Hi',avatarUrl:null,status:'active',createdAt:now,updatedAt:now}
const category={id:cid,name:'Fantasy',displayOrder:0}
const db=(data=store,error=null)=>({calls:[],async rpc(name,args){this.calls.push([name,args]);return {data,error}}})
const fakeRouter=()=>{const r={routes:[]};for(const method of ['use','get','post','put','delete'])r[method]=(...a)=>r.routes.push([method,...a]);return r}
const auth=()=>{},limit=()=>{},writeLimit=()=>{}
const opts=d=>({Router:fakeRouter,db:d,requireUser:auth,readerLimit:limit,readerWriteLimit:writeLimit,readerOrigins:[origin],ready:true,catalogReady:true})
const res=()=>({status(n){this.code=n;return this},json(v){this.body=v;return this}})
const req={method:'POST',headers:{origin,'content-type':'application/json'},user:{type:'reader',user_id:uid},query:{},body:{slug:'moonbooks',name:'Moon',bio:'Hi'}}
const action=(r,m,p)=>r.routes.find(x=>x[0]===m&&x[1]===p)

test('base disabled exposes only safe runtime status', async () => {
  const d = db()
  const r = createSellerReadRouters({...opts(d),ready:false})

  assert.equal(r.readerRouter.routes.length,3)

  const routes = r.readerRouter.routes.filter(x => x[0] !== 'use')
  assert.deepEqual(routes.map(x => x.slice(0,2)),[
    ['get','/runtime'],
  ])

  const response = res()
  await action(r.readerRouter,'get','/runtime').at(-1)({
    query:{},
  },response)

  assert.equal(response.code,200)
  assert.equal(response.body.ok,true)
  assert.equal(response.body.data.ready,false)
  assert.equal(d.calls.length,0)
})


test('catalog disabled keeps runtime and three existing reads', () => {
  const r = createSellerReadRouters({
    ...opts(db()),
    catalogReady:false,
  })

  const routes = r.readerRouter.routes.filter(x => x[0] !== 'use')

  assert.deepEqual(routes.map(x => x.slice(0,2)),[
    ['get','/runtime'],
    ['get','/me'],
    ['get','/me/finance'],
    ['get','/me/finance/history'],
  ])
})

test('catalog requires existing write limiter and safe origins',()=>{assert.throws(()=>createSellerReadRouters({...opts(db()),readerWriteLimit:undefined}));for(const origins of [[],['*'],['http://example.com'],['https://example.com/']])assert.throws(()=>createSellerWriteGuard(origins))})
test('write middleware exact origin and JSON; delete has no body requirement',()=>{const guard=createSellerWriteGuard([origin]);for(const o of [undefined,'null','https://shadowerabook.site.evil.test']){let r=res();guard({...req,headers:{origin:o,'content-type':'application/json'}},r,()=>assert.fail());assert.equal(r.code,403)}let r=res();guard({...req,headers:{origin,'content-type':'text/plain'}},r,()=>assert.fail());assert.equal(r.code,415);let calls=0;guard(req,res(),()=>calls++);guard({...req,method:'DELETE',headers:{origin}},res(),()=>calls++);assert.equal(calls,2)})
test('seven bounded catalog endpoints, no add book, search, public or payment; guard precedes auth',()=>{const r=createSellerReadRouters(opts(db()));const all=r.readerRouter.routes.filter(x=>x[0]!=='use');assert.equal(all.length,11);assert.equal(r.adminRouter.routes.length,2);assert.equal(action(r.readerRouter,'put','/me/store/:storeId/books'),undefined);for(const x of all.filter(x=>['post','put','delete'].includes(x[0]))){assert.equal(x[3],auth);assert.equal(x[4],writeLimit);let response=res();x[2]({...req,headers:{}},response,()=>assert.fail());assert.equal(response.code,403)}})
test('create fixed payload and public response only',async()=>{const d=db({...store,owner_user_id:uid,secret:'not public'});const r=await createSellerCatalogRpc(d).createStore(uid,{slug:'MoonBooks',name:' Moon ',bio:'Hi'});assert.deepEqual(r,store);assert.deepEqual(d.calls,[['shadow_seller_catalog_server_v1',{p_action:'create',p_user:uid,p_store:null,p_payload:{slug:'moonbooks',name:'Moon',bio:'Hi',avatarUrl:null}}]])})
test('no arbitrary new avatar on create',()=>{const d=db();assert.throws(()=>createSellerCatalogRpc(d).createStore(uid,{slug:'moonbooks',name:'Moon',avatarUrl:'https://example.com/image'}),/SELLER_AVATAR_NOT_READY/);assert.equal(d.calls.length,0)})
test('update owner store and exact fields',async()=>{const d=db();await createSellerCatalogRpc(d).updateStore(uid,sid,{name:'Moon',bio:'Hi',avatarUrl:null});assert.deepEqual(d.calls[0][1],{p_action:'update',p_user:uid,p_store:sid,p_payload:{name:'Moon',bio:'Hi',avatarUrl:null}})})
test('category create/edit and reserved names',async()=>{const d=db(category);const api=createSellerCatalogRpc(d);assert.deepEqual(await api.saveCategory(uid,sid,{name:'Fantasy'}),category);assert.equal(d.calls[0][1].p_payload.categoryId,null);await api.saveCategory(uid,sid,{categoryId:cid,name:'Fantasy',displayOrder:0});assert.equal(d.calls[1][1].p_payload.categoryId,cid);assert.throws(()=>api.saveCategory(uid,sid,{name:'PDF'}))})
test('category read rejects overflow and strips secrets',async()=>{const d=db([{...category,secret:'x'}]);assert.deepEqual(await createSellerCatalogRpc(d).listCategories(uid,sid),[category]);await assert.rejects(createSellerCatalogRpc(db(Array(11).fill(category))).listCategories(uid,sid))})
test('owner books page bounded and validated',async()=>{const good={items:[],page:2,pageSize:20,hasNext:false};const d=db(good);assert.deepEqual(await createSellerCatalogRpc(d).listBooks(uid,sid,{page:'2',categoryId:cid}),good);assert.deepEqual(d.calls[0][1].p_payload,{page:2,categoryId:cid});await assert.rejects(createSellerCatalogRpc(db({...good,hasNext:true})).listBooks(uid,sid,{page:2}));await assert.rejects(createSellerCatalogRpc(db({...good,pageSize:100})).listBooks(uid,sid,{page:2}))})
test('remove actions return only boolean and fixed IDs',async()=>{const d=db({removed:true,secret:'x'});const api=createSellerCatalogRpc(d);assert.deepEqual(await api.removeBook(uid,sid,cid),{removed:true});assert.deepEqual(await api.removeCategory(uid,sid,cid),{removed:true});assert.equal(d.calls[0][1].p_action,'remove_book');assert.equal(d.calls[1][1].p_action,'remove_category');await assert.rejects(createSellerCatalogRpc(db({removed:'true'})).removeBook(uid,sid,cid))})
test('unauthorized and spoofed input rejected before RPC',async()=>{const d=db(),router=createSellerReadRouters(opts(d)).readerRouter,h=action(router,'post','/me/store').at(-1);for(const bad of [{...req,body:{...req.body,ownerUserId:sid}},{...req,query:{userId:sid}},{...req,user:{type:'admin',user_id:uid}}]){let r=res();await h(bad,r);assert.ok([400,401].includes(r.code))}assert.equal(d.calls.length,0)})
test('RPC safe error mapping',async()=>{for(const [error,status,code] of [[{message:'SELLER_STORE_NOT_AVAILABLE'},404,'SELLER_STORE_NOT_AVAILABLE'],[{message:'SELLER_AVATAR_NOT_READY'},503,'SELLER_AVATAR_NOT_READY'],[{code:'23505',message:'internal'},409,'SELLER_DUPLICATE'],[{message:'secret SQL'},503,'SELLER_OPERATION_FAILED']])await assert.rejects(createSellerCatalogRpc(db(null,error)).updateStore(uid,sid,{name:'Moon',bio:'Hi',avatarUrl:null}),e=>e.status===status&&e.code===code)})
test('router canonical identity and no money operations',async()=>{const d=db(),router=createSellerReadRouters(opts(d)).readerRouter,r=res();await action(router,'post','/me/store').at(-1)(req,r);assert.equal(r.code,200);assert.equal(d.calls[0][1].p_user,uid)})

import test from 'node:test'
import assert from 'node:assert/strict'
import {registerSellerAdminStatusRoute} from '../routes/sellerAdminStatusRuntime.routes.js'
const store='12345678-1234-1234-1234-123456789abc',actor='abcdef01-1234-1234-1234-123456789abc'
const make=({ready=true,admin={role:'owner',session:{},device:{},admin_id:actor},body={expected:'active',target:'suspended',reason:'  policy violation  ',passkey_pin:'123456'},query={},mode=false,pinOK=true,rpcError,rpcData={storeId:store,status:'suspended'},id=store}={})=>{
 const calls=[],requireAdmin=()=>{},adminWriteLimit=()=>{},writeGuard=()=>{},r={post(...args){calls.push(['registered',...args])}},res={status(n){this.code=n;return this},set(){return this},json(v){this.body=v;return this}}
 registerSellerAdminStatusRoute(r,{ready,requireAdmin,adminWriteLimit,writeGuard,db:{async rpc(...a){calls.push(['rpc',...a]);return {data:rpcData,error:rpcError}}},pinVerifier:async a=>{calls.push(['pin',a.purpose]);return {ok:pinOK,status:{is_enabled:pinOK}}},isSafeMode:async()=>mode})
 return {calls,res,requireAdmin,adminWriteLimit,writeGuard,run:()=>calls[0]?.at(-1)({admin,params:{storeId:id},body,query},res)}
}
const count=(x,kind)=>x.calls.filter(a=>a[0]===kind).length
test('disabled does not mount',()=>assert.equal(make({ready:false}).calls.length,0))
test('missing adapters fail closed',()=>assert.throws(()=>registerSellerAdminStatusRoute({post(){}},{ready:true}),TypeError))
test('mounts exactly one POST with four guards in security order',()=>{
 const x=make();assert.equal(count(x,'registered'),1)
 assert.equal(x.calls[0].length,7)
 const [,path,ipLimit,guard,auth,writeLimit,handler]=x.calls[0]
 assert.equal(path,'/stores/:storeId/status')
 assert.equal(typeof ipLimit,'function');assert.equal(typeof handler,'function')
 assert.equal(guard,x.writeGuard);assert.equal(auth,x.requireAdmin);assert.equal(writeLimit,x.adminWriteLimit)
 assert.equal(new Set([ipLimit,guard,auth,writeLimit,handler]).size,5)
})
test('owner action uses server actor and excludes PIN from RPC',async()=>{const x=make();await x.run();assert.equal(x.res.code,200);assert.deepEqual(x.calls.find(a=>a[0]==='rpc'),['rpc','shadow_seller_admin_status_server_v1',{p_store:store,p_actor:actor,p_expected:'active',p_target:'suspended',p_reason:'policy violation'}]);assert.equal(count(x,'pin'),1)})
test('restore uses reversed transition',async()=>{const x=make({body:{expected:'suspended',target:'active',reason:'reviewed',passkey_pin:'123456'},rpcData:{storeId:store,status:'active'}});await x.run();assert.equal(x.res.code,200)})
for(const role of ['admin','staff','reader'])test('rejects '+role,async()=>{const x=make({admin:{role,session:{},device:{},admin_id:actor}});await x.run();assert.equal(x.res.code,403);assert.equal(count(x,'rpc'),0);assert.equal(count(x,'pin'),0)})
test('rejects owner without device',async()=>{const x=make({admin:{role:'owner',session:{},admin_id:actor}});await x.run();assert.equal(x.res.code,403);assert.equal(count(x,'rpc'),0)})
test('rejects extra actor field',async()=>{const x=make({body:{expected:'active',target:'suspended',reason:'test',passkey_pin:'123456',actor}});await x.run();assert.equal(x.res.code,400);assert.equal(count(x,'rpc'),0)})
test('rejects query',async()=>{const x=make({query:{actor}});await x.run();assert.equal(x.res.code,400)})
test('rejects invalid id',async()=>{const x=make({id:'x'});await x.run();assert.equal(x.res.code,400)})
test('rejects same status',async()=>{const x=make({body:{expected:'active',target:'active',reason:'test',passkey_pin:'123456'}});await x.run();assert.equal(x.res.code,400)})
test('rejects wrong PIN',async()=>{const x=make({pinOK:false});await x.run();assert.equal(x.res.code,403);assert.equal(count(x,'rpc'),0)})
test('safe mode blocks before PIN',async()=>{const x=make({mode:true});await x.run();assert.equal(x.res.code,503);assert.equal(count(x,'pin'),0);assert.equal(count(x,'rpc'),0)})
test('unknown safe mode blocks',async()=>{const x=make({mode:null});await x.run();assert.equal(x.res.code,503);assert.equal(count(x,'rpc'),0)})
test('status conflict is 409, no retry',async()=>{const x=make({rpcError:{message:'SELLER_ADMIN_STATUS_CHANGED'}});await x.run();assert.equal(x.res.code,409);assert.equal(count(x,'rpc'),1)})
test('unknown RPC error hides internal message',async()=>{const x=make({rpcError:{message:'private details'}});await x.run();assert.deepEqual(x.res.body,{ok:false,code:'SELLER_OPERATION_FAILED'});assert.equal(count(x,'rpc'),1)})
test('rejects mismatched response',async()=>{const x=make({rpcData:{storeId:actor,status:'active'}});await x.run();assert.equal(x.res.code,503)})

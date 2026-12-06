import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerReadRpc} from '../services/sellerReadRpc.service.js'
import {createSellerReadRouters,mountSellerRoutes} from '../routes/sellerMount.routes.js'
const uid='00000000-0000-4000-8000-000000000001'
const empty={store:null,bookLimit:100,categoryLimit:10,bookCount:null}
const fakeRouter=()=>({routes:[],use(...a){this.routes.push(['use',...a])},get(...a){this.routes.push(['get',...a])}})
const auth=()=>{},limit=()=>{}
const db=(data=empty,error=null)=>({calls:[],async rpc(name,args){this.calls.push([name,args]);return {data,error}}})
const opts=d=>({Router:fakeRouter,db:d,requireUser:auth,readerLimit:limit,ready:true})
const res=()=>({headers:{},set(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(v){this.body=v;return this}})
const handler=(r,path)=>r.routes.find(x=>x[0]==='get'&&x[1]===path).at(-1)
test('disabled no database dependency and no exposed GET',()=>{const r=createSellerReadRouters({Router:fakeRouter});assert.equal(r.readerRouter.routes.length,2);assert.equal(r.adminRouter.routes.length,2)})
test('explicit readiness requires existing auth',()=>assert.throws(()=>createSellerReadRouters({Router:fakeRouter,ready:true,db:db()})))
test('only three authenticated reads, final deny and admin deny',()=>{const r=createSellerReadRouters(opts(db()));const routes=r.readerRouter.routes.filter(x=>x[0]==='get');assert.deepEqual(routes.map(x=>x[1]),['/me','/me/finance','/me/finance/history']);for(const x of routes){assert.equal(x[3],auth);assert.equal(x[4],limit);const response=res();x[2]({method:'HEAD'},response,()=>assert.fail());assert.equal(response.code,503)}assert.equal(r.adminRouter.routes.length,2)})
test('mount exact isolated prefixes',()=>{let paths=[];mountSellerRoutes({use(p){paths.push(p)}},{Router:fakeRouter});assert.deepEqual(paths,['/api/seller','/api/admin/seller'])})
test('overview exact RPC arguments and allowlisted response',async()=>{const d=db({...empty,secret:'hidden'});assert.deepEqual(await createSellerReadRpc(d)('overview',uid),empty);assert.deepEqual(d.calls,[['shadow_seller_read_server_v1',{p_action:'overview',p_user:uid,p_page:1}]])})
test('invalid action and page never call RPC',async()=>{const d=db(),r=createSellerReadRpc(d);await assert.rejects(r('settle',uid));await assert.rejects(r('overview',uid,2));await assert.rejects(r('history','wrong'));assert.equal(d.calls.length,0)})
test('disabled policy and forbidden errors are safe',async()=>{for(const [message,status] of [['SELLER_DISABLED',503],['SELLER_FORBIDDEN',403],['raw private data',503]])await assert.rejects(createSellerReadRpc(db(null,{message}))('overview',uid),e=>e.status===status&&!e.message.includes('private data'))})
test('missing owner overview count must be null',async()=>assert.rejects(createSellerReadRpc(db({...empty,bookCount:0}))('overview',uid),/SELLER_INVALID_DATABASE_RESPONSE/))
test('finance exact decimal strings only',async()=>{const fields=['balance_diamonds','reserved_diamonds','available_diamonds','seller_net_diamonds','referral_net_diamonds','episode_net_diamonds','pdf_net_usd'];const data=Object.fromEntries(fields.map(k=>[k,'0.00000000']));assert.deepEqual(await createSellerReadRpc(db(data))('finance',uid),data);await assert.rejects(createSellerReadRpc(db({...data,balance_diamonds:0}))('finance',uid))})
test('history strict page and no overfetch',async()=>{const good={items:[],page:2,pageSize:10,mayHaveNext:false};assert.deepEqual(await createSellerReadRpc(db(good))('history',uid,2),good);await assert.rejects(createSellerReadRpc(db({...good,page:1}))('history',uid,2));await assert.rejects(createSellerReadRpc(db({...good,items:Array(11).fill({})}))('history',uid,2))})
test('spoofed query user and non-reader identity rejected before RPC',async()=>{const d=db(),r=createSellerReadRouters(opts(d)).readerRouter;for(const req of [{query:{userId:uid},user:{type:'reader',user_id:uid}},{query:{},user:{type:'admin',user_id:uid}}]){const response=res();await handler(r,'/me')(req,response);assert.ok([400,401].includes(response.code))}assert.equal(d.calls.length,0)})
test('canonical authenticated identity only',async()=>{const d=db(),r=createSellerReadRouters(opts(d)).readerRouter,response=res();await handler(r,'/me')({query:{},user:{type:'reader',user_id:uid},body:{userId:'ignored'}},response);assert.equal(response.code,200);assert.equal(d.calls[0][1].p_user,uid)})

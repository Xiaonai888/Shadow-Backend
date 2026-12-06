import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerGuestTokenCodec,SELLER_GUEST_COOKIE} from '../services/sellerGuestToken.service.js'
import {createSellerGuestClaimRpc} from '../services/sellerGuestClaimRpc.service.js'
import {registerSellerGuestClaimRoute} from '../routes/sellerGuestClaimRuntime.routes.js'
const buyer='00000000-0000-4000-8000-000000000001',story='00000000-0000-4000-8000-000000000002'
const setup=(data={tracked:true,state:'clicked'},error=null)=>{
 let now=Date.parse('2026-12-06T00:00:00Z')
 const codec=createSellerGuestTokenCodec({secret:Buffer.alloc(32,9),now:()=>now}),g=codec.issue()
 const db={calls:[],async rpc(name,args){this.calls.push({name,args});return {data,error}}}
 const headers={cookie:SELLER_GUEST_COOKIE+'='+g.token}
 return {db,codec,g,headers,claim:createSellerGuestClaimRpc({db,codec}),expire:()=>{now+=31*86400000}}
}
test('valid signed cookie, fixed RPC, canonical buyer and story',async()=>{const f=setup();assert.deepEqual(await f.claim({userId:buyer,storyId:story,headers:f.headers}),{tracked:true,state:'clicked'});assert.deepEqual(f.db.calls,[{name:'shadow_seller_guest_claim_server_v1',args:{p_buyer:buyer,p_story:story,p_digest:f.g.digest}}])})
test('no cookie no RPC',async()=>{const f=setup();assert.deepEqual(await f.claim({userId:buyer,storyId:story}),{tracked:false});assert.equal(f.db.calls.length,0)})
test('tampered and expired cookies no RPC',async()=>{const f=setup();assert.deepEqual(await f.claim({userId:buyer,storyId:story,headers:{cookie:f.headers.cookie+'x'}}),{tracked:false});f.expire();assert.deepEqual(await f.claim({userId:buyer,storyId:story,headers:f.headers}),{tracked:false});assert.equal(f.db.calls.length,0)})
test('duplicate cookie denied',async()=>{const f=setup();await assert.rejects(f.claim({userId:buyer,storyId:story,headers:{cookie:f.headers.cookie+'; '+f.headers.cookie}}),/SELLER_INVALID_BODY/);assert.equal(f.db.calls.length,0)})
test('invalid ids never query',async()=>{const f=setup();await assert.rejects(f.claim({userId:'spoof',storyId:story,headers:f.headers}));await assert.rejects(f.claim({userId:buyer,storyId:'wrong',headers:f.headers}));assert.equal(f.db.calls.length,0)})
test('allowlisted response only',async()=>{const f=setup({tracked:true,state:'interested',digest:'secret',buyer_user_id:buyer});assert.deepEqual(await f.claim({userId:buyer,storyId:story,headers:f.headers}),{tracked:true,state:'interested'})})
test('no touch or repeated claim is false',async()=>{const f=setup({tracked:false,secret:'hidden'});assert.deepEqual(await f.claim({userId:buyer,storyId:story,headers:f.headers}),{tracked:false})})
test('invalid database responses rejected',async()=>{for(const data of [null,[],true,{tracked:'true'},{tracked:true,state:'expired'}]){const f=setup(data);await assert.rejects(f.claim({userId:buyer,storyId:story,headers:f.headers}),/SELLER_INVALID_DATABASE_RESPONSE/)}})
test('database errors sanitized',async()=>{for(const [message,status] of [['SELLER_DISABLED',503],['SELLER_FORBIDDEN',403],['raw secret',503]]){const f=setup(null,{message});await assert.rejects(f.claim({userId:buyer,storyId:story,headers:f.headers}),e=>e.status===status&&!e.message.includes('raw secret'))}})
const router=()=>({routes:[],post(...a){this.routes.push(a)}}),guard=()=>{},auth=()=>{},limit=()=>{}
const options=f=>({ready:true,db:f.db,codec:f.codec,writeGuard:guard,requireUser:auth,readerWriteLimit:limit})
const res=()=>({status(n){this.code=n;return this},json(x){this.body=x;return this}})
test('disabled registers nothing',()=>{const r=router();assert.equal(registerSellerGuestClaimRoute(r),false);assert.equal(r.routes.length,0)})
test('security dependencies mandatory',()=>assert.throws(()=>registerSellerGuestClaimRoute(router(),{...options(setup()),requireUser:null})))
test('exact route and guard order',()=>{const r=router();registerSellerGuestClaimRoute(r,options(setup()));assert.deepEqual(r.routes[0].slice(0,4),['/tracking/claim',guard,auth,limit]);assert.equal(r.routes.length,1)})
test('spoofed body and query rejected before RPC',async()=>{const f=setup(),r=router();registerSellerGuestClaimRoute(r,options(f));const h=r.routes[0].at(-1);for(const req of [{body:{storyId:story,userId:buyer}},{body:{storyId:story,digest:f.g.digest}},{body:{storyId:story},query:{cycle:'new_story'}}]){const response=res();await h({headers:f.headers,user:{type:'reader',user_id:buyer},...req},response);assert.equal(response.code,400)}assert.equal(f.db.calls.length,0)})
test('no reader session rejected',async()=>{const f=setup(),r=router();registerSellerGuestClaimRoute(r,options(f));const response=res();await r.routes[0].at(-1)({body:{storyId:story},headers:f.headers,user:{type:'admin',user_id:buyer}},response);assert.equal(response.code,401);assert.equal(f.db.calls.length,0)})
test('canonical reader route returns tracked state only',async()=>{const f=setup(),r=router();registerSellerGuestClaimRoute(r,options(f));const response=res();await r.routes[0].at(-1)({body:{storyId:story},headers:f.headers,user:{type:'reader',user_id:buyer}},response);assert.equal(response.code,200);assert.deepEqual(response.body,{ok:true,data:{tracked:true,state:'clicked'}})})

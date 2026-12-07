import test from 'node:test'
import assert from 'node:assert/strict'
import {sellerAdminWriteReady,createSellerAdminWriteGuard,registerSellerAdminModeration} from '../routes/sellerAdminModeration.routes.js'
const origin='https://admin.shadowerabook.site'
const all={ready:true,adminReady:true,adminStatusReady:true}
const router=()=>({routes:[],post(...args){this.routes.push(args)}})
const auth=()=>{},limit=()=>{}
const db={rpc(){throw new Error('registration must not write')}}
const opts={...all,db,requireAdmin:auth,adminWriteLimit:limit,adminOrigins:[origin]}
const res=()=>({statusCode:0,status(n){this.statusCode=n;return this},json(v){this.body=v;return this}})
test('three gates required',()=>{assert.equal(sellerAdminWriteReady(all),true);for(const k of Object.keys(all)){for(const value of [false,undefined,'true'])assert.equal(sellerAdminWriteReady({...all,[k]:value}),false)}})
test('no gate means no registration or dependencies',()=>{const r=router();registerSellerAdminModeration(r);registerSellerAdminModeration(r,{...all,adminReady:false});assert.equal(r.routes.length,0)})
test('register exactly one POST with IP limiter, origin guard, auth and write limiter in order',()=>{
 const r=router();registerSellerAdminModeration(r,opts)
 assert.equal(r.routes.length,1)
 assert.equal(r.routes[0].length,6)
 const [path,ipLimit,guard,a,l,handler]=r.routes[0]
 assert.equal(path,'/stores/:storeId/status')
 assert.equal(typeof ipLimit,'function');assert.equal(typeof guard,'function')
 assert.equal(a,auth);assert.equal(l,limit);assert.equal(typeof handler,'function')
 assert.equal(new Set([ipLimit,guard,a,l,handler]).size,5)
 const rejected=res();guard({headers:{origin:origin+'.evil.test','content-type':'application/json'}},rejected,()=>assert.fail('origin guard must reject'))
 assert.equal(rejected.statusCode,403)
 let accepted=0;guard({headers:{origin,'content-type':'application/json'}},res(),()=>accepted++)
 assert.equal(accepted,1)
})
test('enabled route cannot start without dependencies',()=>{for(const k of ['db','requireAdmin','adminWriteLimit','adminOrigins'])assert.throws(()=>registerSellerAdminModeration(router(),{...opts,[k]:undefined}))})
test('reject invalid or non-exact origins',()=>{for(const list of [[],null,['http://localhost:5173'],[origin+'/'],['*']])assert.throws(()=>createSellerAdminWriteGuard(list))})
test('reject missing, reader and spoofed origins',()=>{const guard=createSellerAdminWriteGuard([origin]);for(const o of [undefined,'https://www.shadowerabook.site',origin+'.evil.test','null',[origin]]){const r=res();guard({headers:{origin:o,'content-type':'application/json'}},r,()=>assert.fail());assert.equal(r.statusCode,403)}})
test('reject wrong content type',()=>{const guard=createSellerAdminWriteGuard([origin]);for(const type of [undefined,'text/plain','application/jsonx','multipart/form-data']){const r=res();guard({headers:{origin,'content-type':type}},r,()=>assert.fail());assert.equal(r.statusCode,415)}})
test('accept exact HTTPS admin origin and JSON',()=>{const guard=createSellerAdminWriteGuard([origin]);for(const type of ['application/json','application/json; charset=utf-8']){let called=0;guard({headers:{origin,'content-type':type}},res(),()=>called++);assert.equal(called,1)}})

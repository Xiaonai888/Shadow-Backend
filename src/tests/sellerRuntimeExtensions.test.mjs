import test from 'node:test'
import assert from 'node:assert/strict'
import {registerSellerRuntimeExtensions,registerSellerAdminReadRoutes,optionalSellerReader} from '../routes/sellerRuntimeExtensions.routes.js'
import {createSellerGuestTokenCodec} from '../services/sellerGuestToken.service.js'
const uid='00000000-0000-4000-8000-000000000001'
const story='00000000-0000-4000-8000-000000000002'
const router=()=>({routes:[],get(...a){this.routes.push(['GET',...a])},put(...a){this.routes.push(['PUT',...a])},post(...a){this.routes.push(['POST',...a])}})
const db=(data)=>({calls:[],async rpc(name,args){this.calls.push({name,args});return {data,error:null}}})
const auth=()=>{},limit=()=>{},guard=()=>{}
const options=d=>({db:d,requireUser:auth,readerLimit:limit,readerWriteLimit:limit,writeGuard:guard,codec:createSellerGuestTokenCodec({secret:Buffer.alloc(32,1)})})
const res=()=>({code:0,status(n){this.code=n;return this},json(x){this.body=x;return this},append(){}})
const route=(r,m,p)=>r.routes.find(x=>x[0]===m&&x[1]===p)
const handler=(r,m,p)=>route(r,m,p).at(-1)
test('all extensions disabled by default; no dependencies required',()=>{const r=router();registerSellerRuntimeExtensions(r);registerSellerAdminReadRoutes(r);assert.equal(r.routes.length,0)})
test('optional auth never treats present invalid bearer as guest',()=>{let a=0,n=0;const opt=optionalSellerReader(()=>a++);for(const authorization of ['',null,'bad','Bearer expired'])opt({headers:{authorization}},res(),()=>n++);opt({headers:{}},res(),()=>n++);assert.equal(a,4);assert.equal(n,1)})
test('story routes require existing read and write security',()=>{const r=router();assert.throws(()=>registerSellerRuntimeExtensions(r,{...options(db()),storyReady:true,writeGuard:null}));registerSellerRuntimeExtensions(r,{...options(db()),storyReady:true});assert.deepEqual(r.routes.map(x=>x.slice(0,2)),[['GET','/me/store/:storeId/search'],['PUT','/me/store/:storeId/books']]);assert.equal(r.routes[0][3],auth);assert.equal(r.routes[1][2],guard);assert.equal(r.routes[1][3],auth)})
test('public GET HEAD rejected; bearer passed to full auth',()=>{const r=router();registerSellerRuntimeExtensions(r,{...options(db()),publicReady:true});const response=res();r.routes[0][2]({method:'HEAD'},response,()=>assert.fail());assert.equal(response.code,503)})
test('guest storefront uses null viewer, authenticated one uses session identity',async()=>{const d=db({store:{slug:'hello',name:'Store',bio:'',avatarUrl:null},categories:[],items:[]}),r=router();registerSellerRuntimeExtensions(r,{...options(d),publicReady:true});const h=handler(r,'GET','/stores/:slug');for(const [headers,user] of [[{},undefined],[{authorization:'Bearer valid'},{type:'reader',user_id:uid}]]){const response=res();await h({headers,user,query:{},params:{slug:'hello'}},response);assert.equal(response.code,200)}assert.deepEqual(d.calls.map(x=>x.args.p_viewer),[null,uid])})
test('spoofed public viewer query rejected before RPC',async()=>{const d=db(),r=router();registerSellerRuntimeExtensions(r,{...options(d),publicReady:true});const response=res();await handler(r,'GET','/stores/:slug')({headers:{},params:{slug:'hello'},query:{viewer:uid}},response);assert.equal(response.code,400);assert.equal(d.calls.length,0)})
test('tracking has one click and claim, no client read endpoint',()=>{const r=router();registerSellerRuntimeExtensions(r,{...options(db()),trackingReady:true});assert.deepEqual(r.routes.map(x=>x.slice(0,2)),[['POST','/tracking/click'],['POST','/tracking/claim']])})
test('authenticated tracking resumes only; no guest cookie issuance',async()=>{const d=db({tracked:true,state:'clicked'}),r=router();registerSellerRuntimeExtensions(r,{...options(d),trackingReady:true});const response=res();await handler(r,'POST','/tracking/click')({headers:{authorization:'Bearer valid'},user:{type:'reader',user_id:uid},body:{slug:'hello',storyId:story},query:{}},response);assert.equal(response.code,200);assert.equal(d.calls[0].args.p_action,'resume')})
test('admin read is owner only; no moderation route',()=>{const r=router();registerSellerAdminReadRoutes(r,{ready:true,db:db(),requireAdmin:auth,adminLimit:limit});assert.equal(r.routes.length,4);for(const a of r.routes){assert.equal(a[0],'GET');assert.equal(a[3],auth);const response=res();a[4]({admin:{role:'admin'}},response,()=>assert.fail());assert.equal(response.code,403);a[4]({admin:{role:'owner'}},res(),()=>{})}})

import {createSellerReadRouters} from '../routes/sellerMount.routes.js'
const fullRouter=()=>Object.assign(router(),{use(...a){this.routes.push(['USE',...a])},delete(...a){this.routes.push(['DELETE',...a])}})
test('single mount registers extension before final deny and admin independently read-only',()=>{
 const opts={...options(db()),Router:fullRouter,ready:true,catalogReady:true,storyReady:true,publicReady:true,trackingReady:true,adminReady:true,requireAdmin:auth,adminLimit:limit,readerOrigins:['https://www.shadowerabook.site']}
 const {readerRouter,adminRouter}=createSellerReadRouters(opts)
 assert.equal(readerRouter.routes.at(-1)[0],'USE');assert.equal(adminRouter.routes.at(-1)[0],'USE')
 const paths=readerRouter.routes.filter(x=>x[0]!=='USE').map(x=>x[0]+' '+x[1]);assert.equal(paths.length,new Set(paths).size)
 assert.ok(paths.includes('PUT /me/store/:storeId/books'));assert.ok(paths.includes('GET /stores/:slug'));assert.ok(paths.includes('POST /tracking/claim'));assert.ok(!paths.includes('POST /tracking/read'))
 assert.equal(adminRouter.routes.filter(x=>x[0]==='GET').length,4)
})

test('master readiness false exposes only safe runtime status and blocks all extensions', async () => {
  const d = db()

  const {readerRouter,adminRouter} = createSellerReadRouters({
    Router:fullRouter,
    db:d,
    ready:false,
    catalogReady:true,
    storyReady:true,
    publicReady:true,
    trackingReady:true,
    qualifiedReadReady:true,
    adminReady:true,
  })

  assert.equal(readerRouter.routes.length,3)
  assert.equal(adminRouter.routes.length,2)

  const paths = readerRouter.routes
    .filter(x => x[0] !== 'USE')
    .map(x => x.slice(0,2))

  assert.deepEqual(paths,[
    ['GET','/runtime'],
  ])

  const response = res()

  await handler(readerRouter,'GET','/runtime')({
    query:{},
  },response)

  assert.equal(response.code,200)
  assert.deepEqual(response.body,{
    ok:true,
    data:{
      ready:false,
      trackingReady:false,
      avatarReady:false,
      walletReady:false,
    },
  })

  assert.equal(d.calls.length,0)

  const denied = res()
  readerRouter.routes.at(-1).at(-1)({},denied)

  assert.equal(denied.code,503)
  assert.equal(denied.body.code,'SELLER_NOT_READY')
})


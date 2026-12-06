import test from 'node:test'
import assert from 'node:assert/strict'
import {createReferralReadRouters,mountReferralRoutes,createReferralReadRpc} from '../src/routes/referralMount.routes.js'
const id='00000000-0000-4000-8000-000000000001'
const Router=()=>({uses:[],gets:new Map(),use(...f){this.uses.push(...f)},get(path,...f){this.gets.set(path,f)}})
const pass=(req,res,next)=>next()
const response=()=>({statusCode:200,headers:{},set(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}})
function setup(data=[]){const calls=[];const db={rpc:async(name,args)=>{calls.push({name,args});return {data,error:null}}};const routers=createReferralReadRouters({Router,db,requireUser:pass,requireAdmin:pass,readerLimit:pass,adminLimit:pass,ready:true});return {...routers,calls}}
async function get(router,path,req={}){const res=response();await router.gets.get(path).at(-1)(req,res);return res}
test('default disabled: no data routes and no database dependency',()=>{const {readerRouter,adminRouter}=createReferralReadRouters({Router});for(const r of [readerRouter,adminRouter]){assert.equal(r.gets.size,0);const res=response();r.uses.at(-1)({},res);assert.equal(res.statusCode,503)}})
test('mount exactly once at each canonical API prefix',()=>{const paths=[];mountReferralRoutes({use(path){paths.push(path)}},{Router});assert.deepEqual(paths,['/api/referral','/api/admin/referral'])})
test('reader identity from auth and pagination',async()=>{const {readerRouter,calls}=setup();const res=await get(readerRouter,'/history',{user:{user_id:id},query:{page:'2',kind:'transfer'}});assert.equal(res.statusCode,200);assert.equal(res.headers['Cache-Control'],'private, no-store');assert.deepEqual(res.body.data,{items:[],page:2,pageSize:10,hasPrevious:true,mayHaveNext:false});assert.equal(calls[0].args.p_user,id);assert.equal(calls[0].args.p_filter,'transfer')})
test('reject caller-supplied identity and invalid page without database call',async()=>{const {readerRouter,calls}=setup();for(const query of [{user_id:id},{page:'0'}]){const res=await get(readerRouter,'/readers',{user:{user_id:id},query});assert.equal(res.statusCode,400)}assert.equal(calls.length,0)})
test('missing verified identity rejected',async()=>{const {readerRouter,calls}=setup();assert.equal((await get(readerRouter,'/overview',{query:{}})).statusCode,400);assert.equal(calls.length,0)})
test('owner gate rejects ordinary admin and missing identity',()=>{const {adminRouter}=setup();const owner=adminRouter.uses[2];for(const admin of [{role:'admin'},undefined]){const res=response();owner({admin},res,()=>assert.fail('unauthorized next'));assert.equal(res.statusCode,403)}let ok=false;owner({admin:{role:'owner'}},response(),()=>{ok=true});assert.equal(ok,true)})
test('admin search and list contract, username resolved exactly',async()=>{
 const calls=[];const data={items:[],page:1,pageSize:10,mayHaveNext:false};const db={rpc:async(name,args)=>{calls.push({name,args});return {data:name==='shadow_referral_admin_username_server_v1'?(args.p_username==='someone'?id:null):data,error:null}}};const {adminRouter}=createReferralReadRouters({Router,db,requireUser:pass,requireAdmin:pass,readerLimit:pass,adminLimit:pass,ready:true});
 const res=await get(adminRouter,'/readers',{query:{search:id,status:'active'}});assert.equal(res.statusCode,200);assert.equal(calls[0].args.p_search,id);
 assert.equal((await get(adminRouter,'/readers',{query:{search:'@someone'}})).statusCode,200);assert.equal(calls[1].name,'shadow_referral_admin_username_server_v1');assert.equal(calls[2].args.p_search,id);
 const missing=await get(adminRouter,'/readers',{query:{search:'@missing'}});assert.equal(missing.statusCode,200);assert.deepEqual(missing.body.data,data);assert.equal(calls.length,4)
})
test('withdrawal list only: details and mutations absent',()=>{const {readerRouter,adminRouter}=setup();assert.equal(readerRouter.gets.has('/payment/terms'),false);assert.equal(adminRouter.gets.has('/withdrawals/:id'),false);assert.equal(adminRouter.gets.has('/income/export-data'),false);for(const r of [readerRouter,adminRouter]){const res=response();r.uses.at(-1)({},res);assert.equal(res.statusCode,503)}})
test('database errors sanitized and policy disabled preserved',async()=>{for(const [message,code] of [['sensitive internal information','REFERRAL_OPERATION_FAILED'],['REFERRAL_DISABLED','REFERRAL_DISABLED']]){const read=createReferralReadRpc({rpc:async()=>({error:{message}})});await assert.rejects(read('overview',{user:id}),{code})}})

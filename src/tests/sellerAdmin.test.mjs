import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createSellerAdminService} from '../services/sellerAdmin.service.js'
import {createSellerAdminRouter} from '../routes/sellerAdmin.routes.js'
const id='11111111-1111-1111-1111-111111111111', actor='22222222-2222-2222-2222-222222222222'
const allow=async()=>({authorized:true,userId:actor})
const service=opts=>createSellerAdminService({ready:true,authorizeAdmin:allow,...opts})
test('disabled before database access',async()=>{await assert.rejects(createSellerAdminService().list({}),{code:'SELLER_NOT_READY'})})
test('unauthorized cannot read',async()=>{await assert.rejects(service({authorizeAdmin:async()=>({authorized:false})}).list({}),{code:'SELLER_FORBIDDEN'})})
test('search uses parameters and ten rows',async()=>{const s=service({query:async(sql,args)=>{assert.ok(!sql.includes("x' OR"));assert.deepEqual(args,['active',"x' OR",10]);return Array.from({length:11},()=>({id}))}});const r=await s.list({},{page:'2',status:'active',search:"x' OR"});assert.equal(r.items.length,10);assert.equal(r.mayHaveNext,true)})
test('reject invalid filter',async()=>{await assert.rejects(service({}).list({},{status:'hidden'}),{code:'SELLER_ADMIN_INVALID_FILTER'})})
test('detail not found',async()=>{await assert.rejects(service({query:async()=>[]}).detail({},id),{code:'SELLER_STORE_NOT_AVAILABLE'})})
test('income separate units and month scoped',async()=>{const q=async(sql,args)=>{if(sql.includes('book_count'))return [{id,owner_user_id:actor}];assert.deepEqual(args.slice(0,2),[actor,'2025-01-01']);assert.match(sql,/Asia\/Phnom_Penh/);return sql.includes('GROUP BY')?[{currency:'USD'},{currency:'DIAMOND'}]:[]};const r=await service({withTransaction:fn=>fn({query:q})}).income({},id,{month:'2025-01'});assert.equal(r.summary.length,2);assert.equal(r.reportBasis,'purchase_month_cumulative_reversals')})
test('invalid month rejected',async()=>{await assert.rejects(service({}).income({},id,{month:'2025-13'}),{code:'SELLER_ADMIN_INVALID_MONTH'})})
test('status requires step-up',async()=>{await assert.rejects(service({withTransaction:fn=>fn({execute:()=>assert.fail()}),verifyAdminAction:async()=>false}).changeStatus({},id,{expected:'active',target:'suspended',reason:'Review'}),{code:'SELLER_ADMIN_VERIFICATION_REQUIRED'})})
test('status uses verified actor and same transaction',async()=>{const s=service({withTransaction:fn=>fn({execute:async(name,args)=>{assert.equal(name,'shadow_seller_admin_status_v1');assert.equal(args.p_actor,actor);assert.equal(args.p_expected,'active');return args.p_target}}),verifyAdminAction:async(_t,_c,op)=>op.actorId===actor});assert.equal((await s.changeStatus({},id,{expected:'active',target:'suspended',reason:'Review'})).status,'suspended')})
test('closed target disallowed',async()=>{await assert.rejects(service({}).changeStatus({},id,{expected:'active',target:'closed',reason:'Review'}),{code:'SELLER_ADMIN_INVALID_ACTION'})})
test('disabled router registers no endpoints',()=>{const routes=[];const r={use:f=>routes.push(f),get:()=>assert.fail(),post:()=>assert.fail()};createSellerAdminRouter({Router:()=>r});assert.equal(routes.length,2)})
test('enabled router needs real middleware',()=>{assert.throws(()=>createSellerAdminRouter({Router:()=>({use(){}}),ready:true,admin:service({})}),/middleware incomplete/)})

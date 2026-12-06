import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerAdminReadRpc} from '../services/sellerAdminReadRpc.service.js'
const uid='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002',date='2026-12-01T00:00:00Z'
const store={id,owner_user_id:uid,slug:'store',display_name:'Store',bio:'',avatar_url:null,status:'active',created_at:date,updated_at:date,book_count:'100'}
const page=(items=[])=>({items,page:1,pageSize:10,mayHaveNext:false})
const db=(data,error=null)=>({calls:[],async rpc(n,a){this.calls.push([n,a]);return {data,error}}})
test('list maps exact fixed RPC and strips private fields',async()=>{const d=db(page([{...store,email:'private'}])),r=await createSellerAdminReadRpc(d).list();assert.deepEqual(r,page([store]));assert.deepEqual(d.calls,[['shadow_seller_admin_read_server_v1',{p_action:'list',p_store:null,p_page:1,p_search:'',p_status:'all'}]])})
test('detail verifies requested store',async()=>{assert.deepEqual(await createSellerAdminReadRpc(db(store)).detail(id),store);await assert.rejects(createSellerAdminReadRpc(db({...store,id:uid})).detail(id),/SELLER_INVALID_DATABASE_RESPONSE/)})
test('store cap and pagination are checked',async()=>{for(const r of [page([{...store,book_count:'101'}]),page(Array(11).fill(store)),{...page(),mayHaveNext:true}])await assert.rejects(createSellerAdminReadRpc(db(r)).list(),/SELLER_INVALID_DATABASE_RESPONSE/)})
test('bad search/status/month rejected before RPC',()=>{const d=db(),api=createSellerAdminReadRpc(d);assert.throws(()=>api.list({search:'a'}));assert.throws(()=>api.list({status:'unknown'}));assert.throws(()=>api.income(id,{month:'2026-13'}));assert.equal(d.calls.length,0)})
test('income keeps decimal strings and strips buyer data',async()=>{const row={id,story_id:uid,sale_kind:'episode',currency:'DIAMOND',paid_amount:'10.0000',commission_amount:'1.0000',credited_diamonds:'1.0000',reversed_native:'0',reversed_diamonds:'0',purchased_at:date};const base={...page([{...row,buyer_user_id:uid}]),month:'2026-01',reportBasis:'purchase_month_cumulative_reversals',summary:[]};const r=await createSellerAdminReadRpc(db(base)).income(id,{month:'2026-01'});assert.deepEqual(r.items,[row]);await assert.rejects(createSellerAdminReadRpc(db({...base,items:[{...row,paid_amount:10}]})).income(id,{month:'2026-01'}))})
test('safe error mapping',async()=>{await assert.rejects(createSellerAdminReadRpc(db(null,{message:'secret database details'})).list(),e=>e.message==='SELLER_OPERATION_FAILED'&&e.status===503)})

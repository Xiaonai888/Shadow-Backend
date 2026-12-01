import test from 'node:test'
import assert from 'node:assert/strict'
import {encodeCursor,pageQuery,newChat,chatPatch,sendInput,feedback} from './shadowAdminChatInput.js'
import {createShadowAdminChatStore} from './shadowAdminChatStore.service.js'
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const settings={mode:'full_knowledge',scope:'general',language:'km'}
const stamp='2026-11-30T01:02:03.123456+00:00'
const sample={id,project_id:null,title:'Test',pinned:true,archived:false,settings,created_at:stamp,updated_at:stamp}
function fake(rows){const calls=[];const q={};for(const name of ['from','select','eq','or','ilike','order','limit','lt','update','delete','insert','upsert','maybeSingle','single','rpc'])q[name]=(...args)=>{calls.push([name,...args]);return q};q.then=(ok,bad)=>Promise.resolve({data:rows,error:null}).then(ok,bad);return {db:q,calls}}
test('page sizes and strict cursors',()=>{const cursor=encodeCursor({id,at:stamp,pinned:true});assert.deepEqual(pageQuery({limit:'10',cursor,archived:'0'},'chats').cursor,{id,at:stamp,pinned:true});assert.throws(()=>pageQuery({limit:'100'},'chats'));assert.throws(()=>pageQuery({cursor:encodeCursor({id,at:'bad',pinned:true})},'chats'));assert.throws(()=>pageQuery({cursor:encodeCursor({id,at:stamp,pinned:'true'})},'chats'));assert.equal(pageQuery({},'messages').limit,30)})
test('reject owner overrides and malformed writes',()=>{assert.deepEqual(newChat({project_id:null,settings,client_request_id:id}),{project_id:null,settings,client_request_id:id});assert.throws(()=>newChat({project_id:null,settings,client_request_id:id,admin_id:'victim'}));assert.throws(()=>chatPatch({admin_id:'victim'}));assert.throws(()=>chatPatch({pinned:'false'}));assert.throws(()=>sendInput({text:'x',settings:{...settings,mode:'unrestricted'},client_request_id:id}));assert.equal(feedback({value:null}),null)})
test('list fetches 11 and returns 10 with owner filter and cursor',async()=>{const rows=Array.from({length:11},(_,i)=>({...sample,id:`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12,'0')}`}));const {db,calls}=fake(rows);const store=createShadowAdminChatStore({db});const result=await store.listChats('owner-A',pageQuery({limit:'10',cursor:encodeCursor({id,at:stamp,pinned:true})},'chats'));assert.equal(result.chats.length,10);assert.ok(result.next_cursor);assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='admin_id'&&c[2]==='owner-A'));assert.ok(calls.some(c=>c[0]==='limit'&&c[1]===11));assert.ok(calls.some(c=>c[0]==='or'&&c[1].includes('pinned.eq.false')))})
test('cross-account mutation filters and not found response',async()=>{const {db,calls}=fake(null);const store=createShadowAdminChatStore({db});await assert.rejects(store.deleteChat('owner-A',id),e=>e.statusCode===404);assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='admin_id'&&c[2]==='owner-A'));assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='id'&&c[2]===id))})

test('delete turn scopes RPC to authenticated admin and requested conversation',async()=>{
  const reply='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',chat='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const {db,calls}=fake({status:'ok',chat:{...sample,id:chat,admin_id:'private'},deleted_ids:[id,reply]})
  const result=await createShadowAdminChatStore({db}).deleteMessage('owner-A',chat,id)
  assert.deepEqual(calls,[['rpc','shadow_ai_admin_chat_delete_turn_v1',{p_admin_id:'owner-A',p_chat_id:chat,p_message_id:id}]])
  assert.deepEqual(result.deleted_ids,[id,reply]);assert.equal(result.chat.id,chat);assert.equal(result.chat.admin_id,undefined)
})
test('delete turn rejects invalid UUID, missing target and incomplete pair',async()=>{
  const bad=fake(null);await assert.rejects(createShadowAdminChatStore({db:bad.db}).deleteMessage('owner-A',id,'bad'),e=>e.statusCode===400);assert.equal(bad.calls.length,0)
  for(const [data,code] of [[{status:'not_found'},404],[{status:'conflict'},409],[{status:'ok',chat:sample,deleted_ids:[id]},503]]){
    await assert.rejects(createShadowAdminChatStore({db:fake(data).db}).deleteMessage('owner-A',id,id),e=>e.statusCode===code)
  }
})

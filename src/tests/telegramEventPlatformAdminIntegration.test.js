import test from 'node:test'
import assert from 'node:assert/strict'
import {createEventAdmin} from '../services/telegramEvent/admin.service.js'

const id='11111111-1111-4111-8111-111111111111'
const copyId='22222222-2222-4222-8222-222222222222'
const event={id,name:'Event',audience:'reader',status:'active',schedule_mode:'biweekly',schedule_slots:[{day:0,time:'08:00'}],starts_on:'2026-11-29',ends_on:null,revision:2}
const content={language:'km',enabled:true,message:'Event',image_url:null,image_key:null,button_label:null,button_url:null,platforms:['facebook']}
const input={name:event.name,audience:event.audience,status:event.status,schedule_mode:event.schedule_mode,schedule_slots:event.schedule_slots,starts_on:event.starts_on,ends_on:event.ends_on,contents:[content]}
function mock({row={...event,contents:[content]},saveResult=id}={}){
  const calls=[]
  const db={async rpc(name,args){calls.push({name,args});if(name==='telegram_event_platform_detail_v7')return {data:row};if(name==='telegram_event_admin_save_v7')return {data:saveResult};if(name==='telegram_event_history_v7')return {data:{items:[],page:1,has_more:false}};assert.fail(name)}}
  return {db,calls}
}
test('active social Event blocked until runtime is enabled, but draft allowed',async()=>{
  const {db,calls}=mock()
  const admin=createEventAdmin(db,{platformMode:true})
  await assert.rejects(admin.create(input),{code:'EVENT_SOCIAL_DISABLED'})
  assert.equal(calls.length,0)
  assert.deepEqual(await admin.create({...input,status:'draft'}),{id})
  assert.equal(calls[0].name,'telegram_event_admin_save_v7')
  assert.deepEqual(calls[0].args.p_contents[0].platforms,['facebook'])
})
test('social-enabled active save uses v7 and wakes after save',async()=>{
  const {db,calls}=mock();let wakes=0
  const admin=createEventAdmin(db,{platformMode:true,publishingEnabled:()=>true,wake:()=>wakes++})
  assert.deepEqual(await admin.create(input),{id});assert.equal(wakes,1)
  assert.equal(calls[0].args.p_event.schedule_mode,'biweekly');assert.deepEqual(calls[0].args.p_contents[0].platforms,['facebook'])
})
test('legacy update cannot activate saved social selection while runtime disabled',async()=>{
  const {db,calls}=mock();const admin=createEventAdmin(db,{platformMode:true})
  const {platforms,...legacy}=content
  await assert.rejects(admin.update(id,{...input,revision:2,contents:[legacy]}),{code:'EVENT_SOCIAL_DISABLED'})
  assert.deepEqual(calls.map(c=>c.name),['telegram_event_platform_detail_v7'])
})
test('Telegram-only update remains available while social runtime disabled',async()=>{
  const {db,calls}=mock();const admin=createEventAdmin(db,{platformMode:true})
  await admin.update(id,{...input,revision:2,contents:[{...content,platforms:['telegram']}]})
  assert.deepEqual(calls.at(-1).args.p_contents[0].platforms,['telegram'])
  assert.equal(calls.at(-1).args.p_revision,2)
})
test('archive uses v7 with empty content to preserve platform settings',async()=>{
  const {db,calls}=mock();const admin=createEventAdmin(db,{platformMode:true})
  await admin.archive(id,2)
  assert.equal(calls.at(-1).args.p_event.status,'archived');assert.deepEqual(calls.at(-1).args.p_contents,[])
})
test('duplicate preserves platforms but disables language and creates draft',async()=>{
  const {db,calls}=mock({saveResult:copyId});const admin=createEventAdmin(db,{platformMode:true})
  assert.deepEqual(await admin.duplicate(id,2),{id:copyId})
  const args=calls.at(-1).args
  assert.equal(args.p_id,null);assert.equal(args.p_event.status,'draft');assert.equal(args.p_contents[0].enabled,false);assert.deepEqual(args.p_contents[0].platforms,['facebook'])
})
test('new history filter uses shared history RPC',async()=>{
  const {db,calls}=mock();const admin=createEventAdmin(db,{platformMode:true})
  await admin.history({language:'km',platform:'all',page:1});assert.equal(calls[0].name,'telegram_event_history_v7')
})
test('event list normalizes Telegram opt-out and selected platforms',async()=>{
  const list=[{...event,contents:[{language:'km',enabled:true,social_platforms:[{platform:'threads'},{platform:'facebook'}],telegram_opt_out:{language:'km'}},{language:'en',enabled:false,social_platforms:[],telegram_opt_out:null}]}]
  const db={rpc:()=>assert.fail('RPC'),from(name){assert.equal(name,'telegram_events');return {select(query){assert.ok(query.includes('telegram_event_social_platforms'));return this},eq(){return this},neq(){return this},order(){return this},range:async()=>({data:list})}}}
  const result=await createEventAdmin(db,{platformMode:true}).list({language:'km'})
  assert.deepEqual(result.items[0].contents.map(r=>r.platforms),[['facebook','threads'],['telegram']]);assert.ok(!Object.hasOwn(result.items[0].contents[0],'social_platforms'))
})

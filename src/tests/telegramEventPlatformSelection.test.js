import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeEventPlatforms,validatePlatformEventSave,createEventPlatformSelection} from '../services/telegramEvent/eventPlatformSelection.service.js'
const id='11111111-1111-4111-8111-111111111111'
const content={language:'km',enabled:true,message:'Event',image_url:null,image_key:null,button_label:null,button_url:null}
const event={name:'Event',audience:'reader',status:'active',schedule_mode:'weekly',schedule_slots:[{day:1,time:'08:00'}],starts_on:'2026-11-29',ends_on:null}
const input=platforms=>({...event,contents:[{...content,platforms}]})
test('normalize platform order and reject duplicates or unsupported TikTok',()=>{
  assert.deepEqual(normalizeEventPlatforms(['threads','telegram','facebook']),['telegram','facebook','threads'])
  for(const value of [null,['tiktok'],['facebook','facebook'],['unknown']])assert.throws(()=>normalizeEventPlatforms(value),{code:'EVENT_SOCIAL_PLATFORM_INVALID'})
})
test('social-only active event retains content and explicit platform selection',()=>{
  assert.deepEqual(validatePlatformEventSave(input(['facebook'])).contents[0],{...content,platforms:['facebook']})
})
test('old request and pause do not reset explicit selections',()=>{
  assert.deepEqual(validatePlatformEventSave({...event,contents:[content]}).contents,[content])
  assert.deepEqual(validatePlatformEventSave({...event,status:'paused',contents:[]}).contents,[])
})
test('no active destination, Instagram text-only and long Threads caption are rejected',()=>{
  assert.throws(()=>validatePlatformEventSave(input([])),{code:'EVENT_SOCIAL_PLATFORM_REQUIRED'})
  assert.throws(()=>validatePlatformEventSave(input(['instagram'])),{code:'EVENT_SOCIAL_IG_IMAGE_REQUIRED'})
  assert.throws(()=>validatePlatformEventSave({...event,contents:[{...content,message:'a'.repeat(501),platforms:['threads']}]}),{code:'EVENT_SOCIAL_CAPTION_TOO_LONG'})
})
test('draft permits incomplete selection without enabling posting',()=>{
  assert.deepEqual(validatePlatformEventSave({...input(['instagram']),status:'draft'}).contents[0].platforms,['instagram'])
})
test('save uses a single RPC with revision and wakes only after success',async()=>{
  const calls=[];let wakes=0
  const service=createEventPlatformSelection({rpc:async(name,args)=>{calls.push({name,args});return {data:id}}},{wake:()=>wakes++})
  assert.deepEqual(await service.save(id,{...input(['facebook']),revision:2}),{id})
  assert.equal(calls.length,1);assert.equal(calls[0].name,'telegram_event_admin_save_v7');assert.equal(calls[0].args.p_revision,2);assert.deepEqual(calls[0].args.p_contents[0].platforms,['facebook']);assert.equal(wakes,1)
})
test('conflict does not wake or disclose raw DB errors',async()=>{
  const service=createEventPlatformSelection({rpc:async()=>({data:null,error:{message:'EVENT_CONFLICT'}})},{wake:()=>assert.fail('wake')})
  await assert.rejects(service.save(id,{...input(['facebook']),revision:2}),{code:'EVENT_CONFLICT'})
})
test('detail supports legacy Telegram and social-only selections',async()=>{
  const service=createEventPlatformSelection({rpc:async()=>({data:{id,contents:[{...content,platforms:['telegram']},{...content,language:'en',platforms:['threads']}]}})})
  const row=await service.detail(id);assert.deepEqual(row.contents.map(c=>c.platforms),[['telegram'],['threads']])
})

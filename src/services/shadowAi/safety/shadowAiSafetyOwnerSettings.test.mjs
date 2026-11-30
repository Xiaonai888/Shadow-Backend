import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowAiSafetyOwnerSettings} from './shadowAiSafetyOwnerSettings.service.js'
const settings={admin_mode:'off',reader_mode:'monitor',expected_updated_at:'2026-11-30T00:00:00Z'}
const req=(role='owner',body={...settings,pin:'123456'})=>({admin:{role,admin_id:'owner-1'},body})
const build=(verifyPin=async()=>({ok:true}))=>{
  const writes=[]
  const update=createShadowAiSafetyOwnerSettings({verifyPin,monitor:{async update(actor,value){writes.push({actor,value});return value}}})
  return {writes,update}
}
test('owner PIN is verified and never passed to the settings store',async()=>{
  const {writes,update}=build(async input=>{assert.equal(input.purpose,'shadow_ai_monitor_settings_update');assert.equal(input.pin,'123456');return {ok:true}})
  assert.deepEqual(await update(req()),{settings,enforcement_available:false})
  assert.deepEqual(writes[0].value,settings)
})
test('non-owner cannot verify or write',async()=>{
  let called=false
  const {writes,update}=build(async()=>{called=true;return {ok:true}})
  for(const role of ['reader','author','admin','staff'])await assert.rejects(update(req(role)),{statusCode:403})
  assert.equal(called,false);assert.equal(writes.length,0)
})
test('invalid PIN and unsupported enforcement cannot be saved',async()=>{
  const {writes,update}=build()
  await assert.rejects(update(req('owner',{...settings,pin:'123'})),{statusCode:400})
  await assert.rejects(update(req('owner',{...settings,reader_mode:'enforce',pin:'123456'})),{statusCode:400})
  assert.equal(writes.length,0)
})
test('incorrect or locked PIN cannot save',async()=>{
  for(const status of [400,423]){
    const {writes,update}=build(async()=>({ok:false,status}))
    await assert.rejects(update(req()),{statusCode:status===423?423:403});assert.equal(writes.length,0)
  }
})
test('concurrent verification is refused and lock releases after success',async()=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const {update,writes}=build(async()=>{await gate;return {ok:true}})
  const first=update(req())
  await assert.rejects(update(req()),{statusCode:429})
  release();await first;await update(req());assert.equal(writes.length,2)
})

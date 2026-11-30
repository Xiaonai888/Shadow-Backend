import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowAiSafetyObservation} from './shadowAiSafetyObservation.service.js'
const input={audience:'reader',requestId:'00000000-0000-4000-8000-000000000001',text:'test question',language:'en'}
test('monitor result never becomes a content decision',async()=>{
  const observe=createShadowAiSafetyObservation({monitor:{async observe(value){assert.deepEqual(value,input);return {observed:true,categories:['violence'],decision:'blocked'}}}})
  assert.deepEqual(await observe(input),{observed:true,status:'completed'})
})
test('monitor failure is reported without message text',async()=>{
  const errors=[]
  const observe=createShadowAiSafetyObservation({monitor:{async observe(){throw new Error(input.text)}},onError:value=>errors.push(value)})
  assert.deepEqual(await observe(input),{observed:false,status:'unavailable'});assert.deepEqual(errors,['unavailable'])
})
test('invalid audience never reaches monitor',async()=>{
  const observe=createShadowAiSafetyObservation({monitor:{async observe(){assert.fail()}}})
  assert.deepEqual(await observe({...input,audience:'owner'}),{observed:false,status:'invalid_audience'})
})
test('bounded pending calls and timeout',async()=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const observe=createShadowAiSafetyObservation({monitor:{async observe(){await gate;return {observed:true}}},timeoutMs:100})
  const a=observe(input),b=observe(input)
  assert.equal((await observe(input)).status,'busy')
  assert.equal((await a).status,'timeout');assert.equal((await b).status,'timeout')
  assert.equal((await observe(input)).status,'busy')
  release();await new Promise(resolve=>setImmediate(resolve));assert.equal((await observe(input)).status,'completed')
})

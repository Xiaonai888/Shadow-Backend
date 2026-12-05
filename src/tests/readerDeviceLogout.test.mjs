import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const source = (await readFile(new URL('../routes/readerDeviceAccess.routes.js',import.meta.url),'utf8')).replace(/^import .*\n/gm,'')
const mock = `const handlers={}; const mockRouter={use(){},get(){},patch(){},post(path,...h){handlers[path]=h.at(-1)}}; const express={Router:()=>mockRouter}; const requireUser=()=>{}; const createRateLimit=()=>()=>{}; const supabase={from:(table)=>globalThis.db(table)}; const invalidateReaderSessionValidationCache=(v)=>globalThis.invalidated.push(v); export {handlers};\n`
const {handlers}=await import(`data:text/javascript;base64,${Buffer.from(mock+source).toString('base64')}`)
const user={user_id:'u',session_id:'s',device_id:'d',jwt_id:'j'}
const body={user_id:'u',session_id:'s',jwt_id:'j'}
function setup(error=null) {
  const filters={};let update=null;let table=null
  globalThis.invalidated=[]
  globalThis.db=(t)=>{table=t;const q={update(v){update=v;return q},eq(k,v){filters[k]=v;return q},is(k,v){filters[k]=v;return q},select(){return Promise.resolve({data:error?null:[{id:'s'}],error})}};return q}
  const res={statusCode:0,body:null,status(code){this.statusCode=code;return this},json(v){this.body=v;return this}}
  return {res,filters,get update(){return update},get table(){return table}}
}
test('logout scopes revoke to exact authenticated session and clears validation cache',async()=>{
  const f=setup();await handlers['/logout']({user,body},f.res)
  assert.equal(f.res.statusCode,200);assert.equal(f.table,'reader_sessions')
  assert.deepEqual(f.filters,{user_id:'u',id:'s',device_id:'d',jwt_id:'j',revoked_at:null})
  assert.equal(f.update.revoked_reason,'Reader logout');assert.ok(f.update.revoked_at)
  assert.deepEqual(globalThis.invalidated,[{userId:'u',deviceId:'d',sessionIds:['s']}])
})
test('stale request cannot revoke another session',async()=>{
  const f=setup();await handlers['/logout']({user,body:{...body,session_id:'other'}},f.res)
  assert.equal(f.res.statusCode,409);assert.equal(f.update,null)
})
test('stale request cannot revoke another account',async()=>{
  const f=setup();await handlers['/logout']({user,body:{...body,user_id:'other'}},f.res)
  assert.equal(f.res.statusCode,409);assert.equal(f.update,null)
})
test('missing authenticated identity is rejected',async()=>{
  const f=setup();await handlers['/logout']({user:{},body},f.res)
  assert.equal(f.res.statusCode,401);assert.equal(f.update,null)
})
test('database failure is not reported as successful logout',async()=>{
  const f=setup(new Error('database unavailable'));await handlers['/logout']({user,body},f.res)
  assert.equal(f.res.statusCode,503);assert.deepEqual(globalThis.invalidated,[])
})

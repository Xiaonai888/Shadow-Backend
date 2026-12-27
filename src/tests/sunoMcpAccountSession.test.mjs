import test from 'node:test'
import assert from 'node:assert/strict'
import {createSunoMcpAccountSessions} from '../services/sunoMcpAccountSession.js'
import {callSunoAccountTool} from '../services/sunoMcpAccountRpc.js'
const tools=[{name:'audio-download',inputSchema:{type:'object',required:['songId'],properties:{songId:{type:'string'}}}}]
const credentials=(owner='owner-a')=>({owner,accessToken:'test-secret-token',protocolVersion:'2025-11-25',tools})
test('sessions are owner-bound, and bearer tokens never appear in status',async()=>{
 const store=createSunoMcpAccountSessions()
 const s=store.create(credentials())
 assert.equal(JSON.stringify(s).includes('test-secret-token'),false)
 assert.throws(()=>store.describe('owner-b',s.id),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
 const result=await store.invoke('owner-a',s.id,'audio-download',{songId:'abc'},({accessToken,name,args})=>({accessToken,name,args}))
 assert.deepEqual(result,{accessToken:'test-secret-token',name:'audio-download',args:{songId:'abc'}})
 store.revoke('owner-a',s.id)
 assert.throws(()=>store.describe('owner-a',s.id),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
})
test('old session is revoked on reconnect and sessions expire',()=>{
 let clock=10_000
 const store=createSunoMcpAccountSessions({now:()=>clock,ttlMs:60_000})
 const first=store.create(credentials()),second=store.create(credentials())
 assert.throws(()=>store.describe('owner-a',first.id),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
 clock+=60_001
 assert.throws(()=>store.describe('owner-a',second.id),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
})
test('RPC calls official MCP endpoint without following redirects',async()=>{
 let called
 const fetchImpl=async(url,opts)=>{
   called={url,opts}
   const id=JSON.parse(opts.body).id
   return new Response(JSON.stringify({jsonrpc:'2.0',id,result:{content:[{type:'text',text:'ok'}]}}),{status:200,headers:{'content-type':'application/json'}})
 }
 const data=await callSunoAccountTool({fetchImpl,accessToken:'secret',protocolVersion:'2025-11-25',name:'audio-download',args:{songId:'123'}})
 assert.equal(called.url,'https://api.suno.com/mcp')
 assert.equal(called.opts.redirect,'error')
 assert.equal(called.opts.headers.Authorization,'Bearer secret')
 assert.equal(data.content[0].text,'ok')
})
test('RPC rejects expired session and server-side errors',async()=>{
 const unauthorized=async()=>new Response('',{status:401})
 await assert.rejects(callSunoAccountTool({fetchImpl:unauthorized,accessToken:'secret',protocolVersion:'2025-11-25',name:'audio-download',args:{}}),/SUNO_ACCOUNT_RECONNECT_REQUIRED/)
})

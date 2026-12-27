import test from 'node:test'
import assert from 'node:assert/strict'
import { createSunoMcpConnection } from '../services/sunoMcpConnection.service.js'

const MCP='https://api.suno.com/mcp'
const json=(data,opts={})=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json',...(opts.headers||{})}})
const tools=[
 {name:'audio-download',inputSchema:{type:'object',required:['songId'],properties:{songId:{type:'string'}}}},
 {name:'audio-retrieve',inputSchema:{type:'object',required:['songId'],properties:{songId:{type:'string'}}}},
 {name:'library-search',inputSchema:{type:'object',properties:{query:{type:'string'}}}},
]

export function createFakeProvider() {
 const calls=[]
 const fetchImpl=async(url,opts={})=>{
  calls.push({url,opts})
  if(url.endsWith('/.well-known/oauth-protected-resource/mcp'))return json({resource:MCP,authorization_servers:['https://api.suno.com']})
  if(url.endsWith('/.well-known/oauth-authorization-server'))return json({issuer:'https://api.suno.com/',
    authorization_endpoint:'https://api.suno.com/oauth/authorize',token_endpoint:'https://api.suno.com/oauth/token',
    registration_endpoint:'https://api.suno.com/oauth/register',code_challenge_methods_supported:['S256']})
  if(url.endsWith('/oauth/register'))return json({client_id:'test-client-id',token_endpoint_auth_method:'none'})
  if(url.endsWith('/oauth/token'))return json({access_token:'private-access-token',token_type:'Bearer',expires_in:3600})
  if(url===MCP){
   const rpc=JSON.parse(opts.body)
   if(rpc.method==='notifications/initialized')return new Response(null,{status:202})
   if(rpc.method==='initialize')return json({jsonrpc:'2.0',id:rpc.id,result:{protocolVersion:'2025-11-25'}},{headers:{'mcp-session-id':'session-verified'}})
   if(rpc.method==='tools/list')return json({jsonrpc:'2.0',id:rpc.id,result:{tools}})
   if(rpc.method==='tools/call')return json({jsonrpc:'2.0',id:rpc.id,result:{content:[{type:'text',text:'download-ready'}]}})
  }
  throw new Error('Unexpected URL '+url)
 }
 return {fetchImpl,calls}
}

export async function connectTestAccount(flow) {
 const started=await flow.start('owner-1')
 assert.equal(started.status,'pending',JSON.stringify(started))
 const state=new URL(started.authorizationUrl).searchParams.get('state')
 assert.equal(await flow.complete({state,code:'fake-oauth-code'}),true)
 return started.id
}

test('verified OAuth retains a schema-bound owner session without exposing token',async()=>{
 const provider=createFakeProvider()
 const flow=createSunoMcpConnection({fetchImpl:provider.fetchImpl})
 const attemptId=await connectTestAccount(flow)
 const status=flow.status('owner-1',attemptId)
 assert.equal(status.status,'verified')
 assert.ok(status.accountSession?.id)
 assert.equal(status.accountSession.status,'connected')
 assert.ok(!JSON.stringify(status).includes('private-access-token'))
 assert.ok(!JSON.stringify(status).includes('session-verified'))
 assert.deepEqual(status.accountSession.tools.sort(),['audio-download','audio-retrieve','library-search'].sort())
 const result=await flow.invokeAccount('owner-1',status.accountSession.id,'audio-download',{songId:'abc'})
 assert.equal(result.content[0].text,'download-ready')
 const call=provider.calls.find(x=>x.url===MCP && x.opts.body?.includes('tools/call'))
 assert.equal(call.opts.headers.Authorization,'Bearer private-access-token')
 assert.equal(call.opts.headers['Mcp-Session-Id'],'session-verified')
 assert.equal(call.opts.redirect,'error')
})

test('account sessions reject cross-owner use and support explicit disconnect',async()=>{
 const flow=createSunoMcpConnection({fetchImpl:createFakeProvider().fetchImpl})
 const attempt=await connectTestAccount(flow)
 const id=flow.status('owner-1',attempt).accountSession.id
 await assert.rejects(flow.invokeAccount('owner-2',id,'audio-download',{songId:'abc'}),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
 assert.throws(()=>flow.accountStatus('owner-2',id),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
 assert.deepEqual(flow.disconnectAccount('owner-1',id),{ok:true,status:'disconnected'})
 assert.equal(flow.status('owner-1',attempt).accountSession,null)
 await assert.rejects(flow.invokeAccount('owner-1',id,'audio-download',{songId:'abc'}),/SUNO_ACCOUNT_SESSION_NOT_FOUND/)
})

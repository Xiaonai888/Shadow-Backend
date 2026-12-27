import test from 'node:test'
import assert from 'node:assert/strict'
import {createSunoMcpConnection} from '../services/sunoMcpConnection.service.js'
const MCP='https://api.suno.com/mcp'
const json=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}})
function createFakeProvider() {
 const calls=[]
 const fetchImpl=async(url,opts={})=>{
  calls.push({url,opts})
  if(url.endsWith('/.well-known/oauth-protected-resource/mcp'))return json({resource:MCP,authorization_servers:['https://api.suno.com']})
  if(url.endsWith('/.well-known/oauth-authorization-server'))return json({issuer:'https://api.suno.com/',authorization_endpoint:'https://api.suno.com/oauth/authorize',token_endpoint:'https://api.suno.com/oauth/token',registration_endpoint:'https://api.suno.com/oauth/register',code_challenge_methods_supported:['S256']})
  if(url.endsWith('/oauth/register'))return json({client_id:'test-client-id'})
  if(url.endsWith('/oauth/token'))return json({access_token:'private-access-token',token_type:'Bearer'})
  const req=JSON.parse(opts.body)
  if(req.method==='notifications/initialized')return new Response(null,{status:202})
  if(req.method==='initialize')return json({id:req.id,result:{protocolVersion:'2025-11-25'}})
  if(req.method==='tools/list')return json({id:req.id,result:{tools:[{name:'audio-download',inputSchema:{type:'object',required:['songId'],properties:{songId:{type:'string'}}}},{name:'audio-retrieve',inputSchema:{type:'object',properties:{}}}]}})
  if(req.method==='tools/call')return json({id:req.id,result:{content:[]}})
  throw new Error('Unexpected provider call: '+url)
 }
 return {fetchImpl,calls}
}
async function connectTestAccount(flow) {
 const started=await flow.start('owner-1')
 assert.equal(started.status,'pending')
 const state=new URL(started.authorizationUrl).searchParams.get('state')
 assert.equal(await flow.complete({state,code:'test-code'}),true)
 return started.id
}

test('tools/call refuses unknown tools, unsupported parameters and wrong argument types before network',async()=>{
 const provider=createFakeProvider()
 const flow=createSunoMcpConnection({fetchImpl:provider.fetchImpl})
 const attempt=await connectTestAccount(flow)
 const id=flow.status('owner-1',attempt).accountSession.id
 const before=provider.calls.length
 await assert.rejects(flow.invokeAccount('owner-1',id,'shell-execute',{}),/SUNO_TOOL_NOT_ALLOWED/)
 await assert.rejects(flow.invokeAccount('owner-1',id,'audio-download',{evil:true}),/SUNO_TOOL_ARGUMENT_REQUIRED/)
 await assert.rejects(flow.invokeAccount('owner-1',id,'audio-download',{songId:123}),/SUNO_TOOL_ARGUMENT_INVALID/)
 await assert.rejects(flow.invokeAccount('owner-1',id,'audio-download',{songId:'good',extra:'secret'}),/SUNO_TOOL_ARGUMENT_UNSUPPORTED/)
 assert.equal(provider.calls.length,before)
})

test('one-use OAuth state cannot be replayed and cannot create second account',async()=>{
 const provider=createFakeProvider()
 const flow=createSunoMcpConnection({fetchImpl:provider.fetchImpl})
 const started=await flow.start('owner-1')
 const state=new URL(started.authorizationUrl).searchParams.get('state')
 assert.equal(await flow.complete({state,code:'valid-code'}),true)
 assert.equal(await flow.complete({state,code:'valid-code'}),false)
 const first=flow.status('owner-1',started.id)
 assert.equal(first.status,'verified')
 assert.ok(first.accountSession?.id)
})

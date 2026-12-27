import { randomBytes, createHash } from 'node:crypto'
import { createSunoMcpAccountSessions } from './sunoMcpAccountSession.js'
import { callSunoAccountTool } from './sunoMcpAccountRpc.js'

const MCP = 'https://api.suno.com/mcp'
const CALLBACK = 'https://shadow-backend-kucw.onrender.com/api/admin/suno-connection/callback'
const TTL = 10 * 60_000
const MAX_ATTEMPTS = 16
const random = () => randomBytes(32).toString('base64url')
const fail = (stage, code, httpStatus) => Object.assign(new Error(code), { stage, code, httpStatus })
function sunoURL(value, stage) {
  let u
  try { u = new URL(value) } catch { throw fail(stage, 'SUNO_URL_INVALID') }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash ||
      !(u.hostname === 'suno.com' || u.hostname.endsWith('.suno.com'))) {
    throw Object.assign(fail(stage, 'SUNO_UNAPPROVED_ENDPOINT'), { providerHost:u.hostname.slice(0,253) })
  }
  return u
}
const validString = (v, max = 4096) => typeof v === 'string' && v.length > 0 && v.length <= max
const safeState = v => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)
function publicAttempt(a) {
  return { id:a.id, status:a.status, stage:a.stage, code:a.code || null,
    httpStatus:a.httpStatus || null, providerHost:a.providerHost || null,
    stages:a.stages.map(x=>({...x})), tools:a.tools || [],
    accountSession:a.accountSession || null }
}
function mark(a, stage) { a.stage = stage; a.stages.push({stage,status:'running'}) }
function passed(a) { a.stages.at(-1).status = 'pass' }
function failed(a,e) {
  a.status='failed'; a.stage=e?.stage || a.stage
  a.code=typeof e?.code==='string' && /^SUNO_[A-Z0-9_]+$/.test(e.code) ? e.code : 'SUNO_UNEXPECTED_ERROR'
  a.httpStatus=Number.isInteger(e?.httpStatus)?e.httpStatus:null
  a.providerHost=typeof e?.providerHost==='string' && /^[a-zA-Z0-9.-]{1,253}$/.test(e.providerHost)?e.providerHost:null
  if(a.stages.length) a.stages.at(-1).status='failed'
}
async function readPayload(response,stage,id) {
  const reader=response.body?.getReader()
  if(!reader) throw fail(stage,'SUNO_EMPTY_RESPONSE')
  const decoder=new TextDecoder()
  let data='', total=0
  const sse=(response.headers.get('content-type')||'').includes('text/event-stream')
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if(done) break
      total+=value.byteLength
      if(total>512*1024) throw fail(stage,'SUNO_RESPONSE_TOO_LARGE')
      data+=decoder.decode(value,{stream:true})
      if(sse) {
        const blocks=data.split(/\r?\n\r?\n/)
        data=blocks.pop()||''
        for(const block of blocks) {
          const raw=block.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n')
          if(!raw)continue
          let payload
          try { payload=JSON.parse(raw) } catch { continue }
          if(payload.id===id) return payload
        }
      }
    }
    if(sse) throw fail(stage,'SUNO_MCP_RESPONSE_MISSING')
    try { return JSON.parse(data+decoder.decode()) } catch { throw fail(stage,'SUNO_RESPONSE_INVALID') }
  } finally { await reader.cancel().catch(()=>{}) }
}

export function createSunoMcpConnection({fetchImpl=globalThis.fetch,now=Date.now,accountSessions=createSunoMcpAccountSessions({now})}={}) {
  const attempts=new Map(), states=new Map(), registrations=new Map()
  let starting=false
  async function request(url,stage,options={},accepted=null,id=null) {
    const target=sunoURL(url,stage)
    const timeout=AbortSignal.timeout(12000)
    let response
    try { response=await fetchImpl(target.href,{...options,redirect:'error',signal:timeout}) }
    catch { throw fail(stage,'SUNO_NETWORK_REQUEST_FAILED') }
    if(!(accepted?accepted.includes(response.status):response.ok)) {
      await response.body?.cancel().catch(()=>{})
      throw fail(stage,'SUNO_HTTP_ERROR',response.status)
    }
    if(response.status===202 || response.status===204) return {response,data:null}
    try { return {response,data:await readPayload(response,stage,id)} }
    catch(e) { throw e?.stage?e:fail(stage,'SUNO_RESPONSE_READ_FAILED') }
  }
  function prune() {
    for(const [id,a] of attempts) if(a.expiresAt<=now()) {
      attempts.delete(id)
      if(a.state)states.delete(a.state)
    }
  }
  async function discover(a) {
    mark(a,'RESOURCE_DISCOVERY')
    let resource
    try { resource=(await request('https://api.suno.com/.well-known/oauth-protected-resource/mcp',a.stage)).data }
    catch(e) {
      if(e.httpStatus!==404)throw e
      resource=(await request('https://api.suno.com/.well-known/oauth-protected-resource',a.stage)).data
    }
    if(!resource || !Array.isArray(resource.authorization_servers) || !resource.authorization_servers.length ||
        ![MCP,'https://api.suno.com','https://api.suno.com/'].includes(resource.resource)) {
      throw fail(a.stage,'SUNO_RESOURCE_METADATA_INVALID')
    }
    const issuer=sunoURL(resource.authorization_servers[0],a.stage)
    if(issuer.search)throw fail(a.stage,'SUNO_ISSUER_INVALID')
    passed(a);mark(a,'AUTH_SERVER_DISCOVERY')
    const path=issuer.pathname.replace(/\/$/,'')
    let meta
    try {meta=(await request(issuer.origin+'/.well-known/oauth-authorization-server'+path,a.stage)).data}
    catch(e) {
      if(e.httpStatus!==404)throw e
      meta=(await request(issuer.origin+path+'/.well-known/openid-configuration',a.stage)).data
    }
    if(!meta || !validString(meta.issuer) || new URL(meta.issuer).href!==issuer.href ||
        !Array.isArray(meta.code_challenge_methods_supported) || !meta.code_challenge_methods_supported.includes('S256')) {
      throw fail(a.stage,'SUNO_OAUTH_METADATA_INVALID')
    }
    const authorization=sunoURL(meta.authorization_endpoint,a.stage).href
    const token=sunoURL(meta.token_endpoint,a.stage).href
    passed(a);mark(a,'CLIENT_REGISTRATION')
    let clientId=registrations.get(issuer.href)
    if(!clientId) {
      if(!meta.registration_endpoint)throw fail(a.stage,'SUNO_CLIENT_REGISTRATION_REQUIRED')
      const registration=sunoURL(meta.registration_endpoint,a.stage).href
      const {data}=await request(registration,a.stage,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({client_name:'Shadow Admin',redirect_uris:[CALLBACK],response_types:['code'],
          grant_types:['authorization_code'],token_endpoint_auth_method:'none'})})
      if(!validString(data?.client_id,1024) || (data.token_endpoint_auth_method && data.token_endpoint_auth_method!=='none'))
        throw fail(a.stage,'SUNO_CLIENT_REGISTRATION_UNSUPPORTED')
      clientId=data.client_id
      if(registrations.size<8)registrations.set(issuer.href,clientId)
    }
    passed(a)
    return {authorization,token,clientId}
  }
  async function start(owner) {
    prune()
    if(starting)throw fail('RESOURCE_DISCOVERY','SUNO_CONNECTION_BUSY')
    if(attempts.size>=MAX_ATTEMPTS)throw fail('RESOURCE_DISCOVERY','SUNO_ATTEMPT_LIMIT')
    if([...attempts.values()].some(a=>a.owner===owner&&['starting','verifying'].includes(a.status)))
      throw fail('RESOURCE_DISCOVERY','SUNO_CONNECTION_ALREADY_PENDING')
    for(const a of attempts.values())if(a.owner===owner && a.status==='pending'){cancel(owner,a.id);attempts.delete(a.id)}
    const a={id:random(),owner,expiresAt:now()+TTL,status:'starting',stage:'RESOURCE_DISCOVERY',stages:[]}
    attempts.set(a.id,a);starting=true
    try {
      a.config=await discover(a)
      mark(a,'ACCOUNT_AUTHORIZATION');a.state=random();a.verifier=random()
      const challenge=createHash('sha256').update(a.verifier).digest('base64url')
      const url=new URL(a.config.authorization)
      for(const [k,v] of Object.entries({client_id:a.config.clientId,response_type:'code',redirect_uri:CALLBACK,
        state:a.state,code_challenge:challenge,code_challenge_method:'S256',resource:MCP}))url.searchParams.set(k,v)
      a.status='pending';a.expiresAt=now()+TTL;states.set(a.state,a.id)
      return {...publicAttempt(a),authorizationUrl:url.href}
    } catch(e) {failed(a,e);return publicAttempt(a)}
    finally {starting=false}
  }
  function status(owner,id) {
    prune();const a=attempts.get(id)
    if(!a || a.owner!==owner)throw fail('STATUS','SUNO_ATTEMPT_NOT_FOUND',404)
    if(a.accountSession) {
      try {a.accountSession=accountSessions.describe(owner,a.accountSession.id)}
      catch {a.accountSession=null}
    }
    return publicAttempt(a)
  }
  function cancel(owner,id) {
    prune();const a=attempts.get(id)
    if(!a||a.owner!==owner)throw fail('STATUS','SUNO_ATTEMPT_NOT_FOUND',404)
    if(a.status!=='pending')throw fail('ACCOUNT_AUTHORIZATION','SUNO_ATTEMPT_NOT_PENDING')
    states.delete(a.state);delete a.state;delete a.config;delete a.verifier
    a.status='cancelled';a.code='SUNO_CONNECTION_CANCELLED';a.stages.at(-1).status='cancelled'
    return publicAttempt(a)
  }
  async function complete({state,code,error}) {
    prune()
    if(!safeState(state))return false
    const id=states.get(state),a=attempts.get(id)
    if(!a||a.status!=='pending')return false
    states.delete(state);a.state=null;a.status='verifying'
    try {
      if(error||!validString(code))throw fail(a.stage,'SUNO_AUTHORIZATION_DENIED')
      passed(a);mark(a,'TOKEN_EXCHANGE')
      const {data}=await request(a.config.token,a.stage,{method:'POST',
        headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
          grant_type:'authorization_code',code,redirect_uri:CALLBACK,client_id:a.config.clientId,
          code_verifier:a.verifier,resource:MCP})})
      if(!validString(data?.access_token,16384)||String(data.token_type).toLowerCase()!=='bearer')
        throw fail(a.stage,'SUNO_TOKEN_INVALID')
      const token=data.access_token
      passed(a);mark(a,'MCP_INITIALIZE')
      const headers={Authorization:'Bearer '+token,Accept:'application/json, text/event-stream','Content-Type':'application/json'}
      const call=async(method,params,id)=>request(MCP,a.stage,{method:'POST',headers,body:JSON.stringify({
        jsonrpc:'2.0',...(id===undefined?{}:{id}),method,...(params===undefined?{}:{params})})},null,id)
      const init=await call('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Shadow Admin',version:'1.0.0'}},1)
      const version=init.data?.result?.protocolVersion
      if(init.data?.id!==1 || !['2025-11-25','2025-06-18','2025-03-26'].includes(version))
        throw fail(a.stage,'SUNO_MCP_INITIALIZE_FAILED')
      headers['MCP-Protocol-Version']=version
      const sessionId=init.response.headers.get('mcp-session-id')
      if(sessionId) {
        if(!validString(sessionId,1024)||!/^[\x21-\x7e]+$/.test(sessionId))throw fail(a.stage,'SUNO_MCP_SESSION_INVALID')
        headers['Mcp-Session-Id']=sessionId
      }
      await call('notifications/initialized',undefined,undefined)
      passed(a);mark(a,'MCP_TOOLS_DISCOVERY')
      const allowed=new Set(['account-me','library-search','audio-retrieve','audio-download','visuals-download'])
      const found=new Map();let cursor
      for(let i=0;i<5;i++) {
        const list=await call('tools/list',cursor?{cursor}:{},2+i)
        if(list.data?.id!==2+i||!Array.isArray(list.data?.result?.tools))throw fail(a.stage,'SUNO_TOOLS_LIST_FAILED')
        for(const tool of list.data.result.tools)if(allowed.has(tool?.name))found.set(tool.name,tool)
        cursor=list.data.result.nextCursor
        if(!cursor)break
        if(!validString(cursor,1024))throw fail(a.stage,'SUNO_TOOLS_LIST_INVALID')
      }
      a.tools=[...found.keys()]
      if(!found.has('audio-download')||!found.has('audio-retrieve'))
        throw fail(a.stage,'SUNO_DOWNLOAD_TOOLS_NOT_CONFIRMED')
      // Store the provider's *actual* schemas and bearer token in an owner-only in-memory session.
      // Do not expose them in the callback, status response, logs, or Supabase.
      a.accountSession=accountSessions.create({owner:a.owner,accessToken:token,tools:[...found.values()],
        protocolVersion:version,sessionId})
      passed(a);a.status='verified';a.code='SUNO_TEST_CONNECTION_VERIFIED'
      return true
    } catch(e) {failed(a,e);return false}
    finally {delete a.verifier;delete a.config;a.expiresAt=now()+TTL}
  }
  function accountStatus(owner,id) {return accountSessions.describe(owner,id)}
  function disconnectAccount(owner,id) {
    const result=accountSessions.revoke(owner,id)
    for(const a of attempts.values()) if(a.owner===owner && a.accountSession?.id===id)a.accountSession=null
    return result
  }
  async function invokeAccount(owner,id,name,args) {
    try {
      return await accountSessions.invoke(owner,id,name,args,credentials=>callSunoAccountTool({fetchImpl,...credentials}))
    } catch(e) {
      if(e?.code==='SUNO_ACCOUNT_RECONNECT_REQUIRED') {
        accountSessions.revokeOwner(owner)
        for(const a of attempts.values())if(a.owner===owner)a.accountSession=null
      }
      throw e
    }
  }
  async function downloadSong(owner,id,link) { return invokeAccount(owner,id,'audio-download',accountSessions.prepareSong(owner,id,link)) }
  return {start,status,cancel,complete,accountStatus,disconnectAccount,invokeAccount,downloadSong}
}

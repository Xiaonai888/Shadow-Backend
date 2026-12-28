import { SunoAccountError } from './sunoMcpToolPolicy.js'
const MCP_ENDPOINT = 'https://api.suno.com/mcp'
const MAX_RESPONSE = 256 * 1024
let requestCounter = 0

function fault(code,status=502,stage='MCP_REQUEST',extra={}) {
  const e=new SunoAccountError(code,status)
  e.stage=stage
  e.diagnostics={stage,code,httpStatus:status,...extra}
  return e
}
function decorate(error, stage) {
  if(!error.stage)error.stage=stage
  if(!error.diagnostics)error.diagnostics={stage:error.stage,code:error.code,httpStatus:error.httpStatus}
  return error
}
async function readLimitedBody(response,signal) {
  const reader=response.body?.getReader()
  if (!reader) throw fault('SUNO_MCP_EMPTY_RESPONSE',502,'MCP_RESPONSE_READ')
  const decoder=new TextDecoder()
  let data='', bytes=0
  try {
    while(true) {
      if (signal?.aborted) throw fault('SUNO_MCP_CANCELLED',502,'MCP_RESPONSE_READ')
      const {value,done}=await reader.read()
      if(done)break
      bytes+=value.byteLength
      if(bytes>MAX_RESPONSE)throw fault('SUNO_MCP_RESPONSE_TOO_LARGE',502,'MCP_RESPONSE_READ')
      data+=decoder.decode(value,{stream:true})
    }
    return data+decoder.decode()
  } finally { await reader.cancel().catch(()=>{}) }
}

function parseRpc(text, contentType, id) {
  if (contentType.includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const raw=block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n')
      if(!raw)continue
      let obj
      try{obj=JSON.parse(raw)}catch{continue}
      if(obj.id===id)return obj
    }
    throw fault('SUNO_MCP_RESPONSE_MISSING',502,'MCP_RESPONSE_PARSE')
  }
  let obj
  try {obj=JSON.parse(text)}catch {throw fault('SUNO_MCP_RESPONSE_INVALID',502,'MCP_RESPONSE_PARSE')}
  if(obj?.id!==id)throw fault('SUNO_MCP_RESPONSE_ID_MISMATCH',502,'MCP_RESPONSE_PARSE')
  return obj
}

export async function callSunoAccountTool({fetchImpl=globalThis.fetch,accessToken,protocolVersion,sessionId,name,args,signal}={}) {
  if (typeof fetchImpl !== 'function' || typeof accessToken!=='string' || !accessToken || accessToken.length>16384 ||
      !['2025-11-25','2025-06-18','2025-03-26'].includes(protocolVersion)) throw fault('SUNO_MCP_CREDENTIALS_INVALID',400,'MCP_VALIDATE')
  if (typeof name!=='string' || !name || !args || typeof args!=='object' || Array.isArray(args))
    throw fault('SUNO_MCP_TOOL_INVALID',400,'MCP_VALIDATE')
  const id=++requestCounter
  const controller=new AbortController()
  let timedOut=false
  const timer=setTimeout(()=>{timedOut=true;controller.abort()},12000)
  const cancel=()=>controller.abort()
  if(signal?.aborted)controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  let stage='MCP_CONNECT', responseStatus=null
  try {
    const headers={Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':protocolVersion}
    if(sessionId)headers['Mcp-Session-Id']=sessionId
    const response=await fetchImpl(MCP_ENDPOINT,{
      method:'POST',redirect:'error',headers,signal:controller.signal,
      body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}}),
    })
    responseStatus=response.status
    stage='MCP_HTTP_RESPONSE'
    if (!response.ok) {
      await response.body?.cancel().catch(()=>{})
      throw fault(response.status===401?'SUNO_ACCOUNT_RECONNECT_REQUIRED':
        response.status===429?'SUNO_MCP_RATE_LIMIT':'SUNO_MCP_HTTP_ERROR',response.status,stage)
    }
    stage='MCP_RESPONSE_READ'
    const body=await readLimitedBody(response,controller.signal)
    stage='MCP_RESPONSE_PARSE'
    const result=parseRpc(body,response.headers.get('content-type')||'',id)
    stage='MCP_PROVIDER_RESULT'
    // Never return provider error bodies: they may contain sensitive URLs or data.
    if(result.error) throw fault('SUNO_MCP_TOOL_ERROR',502,stage)
    if(!result.result || typeof result.result!=='object') throw fault('SUNO_MCP_RESULT_INVALID',502,stage)
    return result.result
  } catch(error) {
    if(error instanceof SunoAccountError)throw decorate(error,stage)
    const code=timedOut?'SUNO_MCP_TIMEOUT':controller.signal.aborted?'SUNO_MCP_CANCELLED':'SUNO_MCP_NETWORK_FAILED'
    throw fault(code,502,stage,{...(responseStatus!==null?{providerHttpStatus:responseStatus}:{})})
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
  }
}

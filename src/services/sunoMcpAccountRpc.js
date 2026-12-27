import { SunoAccountError } from './sunoMcpToolPolicy.js'
const MCP_ENDPOINT = 'https://api.suno.com/mcp'
const MAX_RESPONSE = 256 * 1024
let requestCounter = 0

async function readLimitedBody(response,signal) {
  const reader=response.body?.getReader()
  if (!reader) throw new SunoAccountError('SUNO_MCP_EMPTY_RESPONSE',502)
  const decoder=new TextDecoder()
  let data='', bytes=0
  try {
    while(true) {
      if (signal?.aborted) throw new SunoAccountError('SUNO_MCP_CANCELLED',499)
      const {value,done}=await reader.read()
      if(done)break
      bytes+=value.byteLength
      if(bytes>MAX_RESPONSE)throw new SunoAccountError('SUNO_MCP_RESPONSE_TOO_LARGE',502)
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
    throw new SunoAccountError('SUNO_MCP_RESPONSE_MISSING',502)
  }
  let obj
  try {obj=JSON.parse(text)}catch {throw new SunoAccountError('SUNO_MCP_RESPONSE_INVALID',502)}
  if(obj?.id!==id)throw new SunoAccountError('SUNO_MCP_RESPONSE_ID_MISMATCH',502)
  return obj
}

export async function callSunoAccountTool({fetchImpl=globalThis.fetch,accessToken,protocolVersion,sessionId,name,args,signal}={}) {
  if (typeof fetchImpl !== 'function' || typeof accessToken!=='string' || !accessToken || accessToken.length>16384 ||
      !['2025-11-25','2025-06-18','2025-03-26'].includes(protocolVersion)) throw new SunoAccountError('SUNO_MCP_CREDENTIALS_INVALID')
  if (typeof name!=='string' || !name || !args || typeof args!=='object' || Array.isArray(args))
    throw new SunoAccountError('SUNO_MCP_TOOL_INVALID')
  const id=++requestCounter
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),12000)
  const cancel=()=>controller.abort()
  if(signal?.aborted)controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  try {
    const headers={Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':protocolVersion}
    if(sessionId)headers['Mcp-Session-Id']=sessionId
    const response=await fetchImpl(MCP_ENDPOINT,{
      method:'POST',redirect:'error',headers,signal:controller.signal,
      body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}}),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(()=>{})
      throw new SunoAccountError(response.status===401?'SUNO_ACCOUNT_RECONNECT_REQUIRED':
        response.status===429?'SUNO_MCP_RATE_LIMIT':'SUNO_MCP_HTTP_ERROR',response.status)
    }
    const result=parseRpc(await readLimitedBody(response,controller.signal),response.headers.get('content-type')||'',id)
    if(result.error) throw new SunoAccountError('SUNO_MCP_TOOL_ERROR',502)
    if(!result.result || typeof result.result!=='object') throw new SunoAccountError('SUNO_MCP_RESULT_INVALID',502)
    // Tools may provide binary blobs, signed URLs, or text. Do not expose raw credentials
    // or proxy arbitrary returned URLs. Media retrieval needs a separately reviewed adapter.
    return result.result
  } catch(error) {
    if(error instanceof SunoAccountError)throw error
    throw new SunoAccountError(controller.signal.aborted?'SUNO_MCP_TIMEOUT_OR_CANCELLED':'SUNO_MCP_NETWORK_FAILED',502)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
  }
}

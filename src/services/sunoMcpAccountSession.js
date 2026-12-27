import { songArguments } from './sunoMcpSongArguments.js'
import { randomBytes } from 'node:crypto'
import { SunoAccountError, listAllowedSunoTools, validateSunoToolCall } from './sunoMcpToolPolicy.js'

const DEFAULT_TTL = 20 * 60_000
const MAX_SESSIONS = 16
const secret = () => randomBytes(32).toString('base64url')

// In-memory sessions: never store access tokens in Supabase, logs or client responses.
// A Render restart intentionally disconnects sessions. Reconnect before continuing.
export function createSunoMcpAccountSessions({now=Date.now, ttlMs=DEFAULT_TTL, maxSessions=MAX_SESSIONS}={}) {
  const sessions = new Map()
  const byOwner = new Map()
  const duration = Math.min(Math.max(Number(ttlMs)||DEFAULT_TTL,60_000),60*60_000)
  const cap = Math.min(Math.max(Number(maxSessions)||MAX_SESSIONS,1),32)
  function prune() {
    for (const [id, session] of sessions) if (session.expiresAt <= now()) remove(id)
  }
  function remove(id) {
    const session=sessions.get(id)
    if (!session) return
    sessions.delete(id)
    if (byOwner.get(session.owner) === id) byOwner.delete(session.owner)
    // Forget the last application reference to these credentials.
    session.accessToken=null
    session.sessionId=null
  }
  function create({owner,accessToken,tools,protocolVersion,sessionId=null}) {
    prune()
    if (typeof owner !== 'string' || !owner.trim() || owner.length > 256 ||
        typeof accessToken !== 'string' || !accessToken || accessToken.length > 16384) {
      throw new SunoAccountError('SUNO_ACCOUNT_SESSION_INVALID')
    }
    if (!['2025-11-25','2025-06-18','2025-03-26'].includes(protocolVersion))
      throw new SunoAccountError('SUNO_MCP_PROTOCOL_INVALID')
    if (sessionId !== null && (typeof sessionId !== 'string' || sessionId.length > 1024 || !/^[\x21-\x7e]+$/.test(sessionId)))
      throw new SunoAccountError('SUNO_MCP_SESSION_INVALID')
    const allowedTools = listAllowedSunoTools(tools)
    if (byOwner.has(owner)) remove(byOwner.get(owner))
    if (sessions.size >= cap) throw new SunoAccountError('SUNO_ACCOUNT_SESSION_LIMIT', 429)
    const id=secret(), session={id,owner,accessToken,tools:allowedTools,protocolVersion,sessionId,expiresAt:now()+duration}
    sessions.set(id,session); byOwner.set(owner,id)
    return describe(owner,id)
  }
  function lookup(owner,id) {
    prune()
    const session=sessions.get(id)
    if (!session || session.owner!==owner || byOwner.get(owner)!==id) throw new SunoAccountError('SUNO_ACCOUNT_SESSION_NOT_FOUND',404)
    return session
  }
  function describe(owner,id) {
    const s=lookup(owner,id)
    return {id:s.id,status:'connected',expiresAt:s.expiresAt,tools:s.tools.map(x=>x.name)}
  }
  function invoke(owner,id,name,args,runner) {
    const s=lookup(owner,id)
    if (typeof runner !== 'function') throw new SunoAccountError('SUNO_ACCOUNT_RUNNER_INVALID')
    const validated=validateSunoToolCall(s.tools,name,args)
    return runner({accessToken:s.accessToken,protocolVersion:s.protocolVersion,sessionId:s.sessionId,name,args:validated})
  }
  function prepareSong(owner,id,link) { return songArguments(lookup(owner,id).tools,link) }
  function revoke(owner,id) { lookup(owner,id);remove(id);return {ok:true,status:'disconnected'} }
  function revokeOwner(owner) { const id=byOwner.get(owner);if(id)remove(id) }
  return {create,describe,invoke,revoke,revokeOwner,prepareSong}
}

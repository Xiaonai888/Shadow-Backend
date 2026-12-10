import { uuid } from './policy.js'
import { workspaceDraftInput, workspaceDiscardInput, workspaceDraftPage, workspaceOperations } from './workspacePolicy.js'
import { workspaceRpc, workspaceUnavailable } from './workspaceRpc.js'
const safeId = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const validVersion = v => Number.isSafeInteger(v) && v >= 1
function checkedDraft(row) {
  if (row === null) return null
  if (!row || !safeId(row.id) || !validVersion(row.version) || typeof row.name !== 'string' || Array.from(row.name).length > 200 || typeof row.stale !== 'boolean' || typeof row.updated_at !== 'string') throw workspaceUnavailable()
  if (row.structure_id === null ? row.base_revision !== null : !safeId(row.structure_id) || !Number.isSafeInteger(row.base_revision) || row.base_revision < 0) throw workspaceUnavailable()
  if (row.cover_id !== null && !safeId(row.cover_id)) throw workspaceUnavailable()
  let operations
  try { operations = workspaceOperations(row.operations) } catch { throw workspaceUnavailable() }
  return { id:row.id, structure_id:row.structure_id, base_revision:row.base_revision, version:row.version,
    name:row.name, cover_id:row.cover_id, operations, updated_at:row.updated_at, stale:row.stale }
}
export function createWorkspaceDraftService(call = workspaceRpc) {
  const sync = (user, action, args = {}) => call('cr_workspace_sync_v1', user, { ...args, p_action:action })
  async function get(user, id) {
    const draftId = uuid(id), r = await sync(user,'get',{p_draft_id:draftId}), draft = checkedDraft(r.draft)
    if (draft && draft.id !== draftId) throw workspaceUnavailable()
    return {ok:true,draft}
  }
  async function find(user, structureId) {
    const id = uuid(structureId), r = await sync(user,'find',{p_structure_id:id}), draft = checkedDraft(r.draft)
    if (draft && draft.structure_id !== id) throw workspaceUnavailable()
    return {ok:true,draft}
  }
  async function list(user, query = {}) {
    const r = await sync(user,'list',{p_page:workspaceDraftPage(query)})
    if (!Array.isArray(r.items) || r.items.length > 20 || typeof r.has_more !== 'boolean') throw workspaceUnavailable()
    const items = r.items.map(row => {
      if (!row || !safeId(row.id) || (row.structure_id !== null && !safeId(row.structure_id)) || !validVersion(row.version) || typeof row.name !== 'string' || typeof row.updated_at !== 'string') throw workspaceUnavailable()
      return {id:row.id,structure_id:row.structure_id,name:row.name,version:row.version,updated_at:row.updated_at}
    })
    return {ok:true,items,has_more:r.has_more}
  }
  async function put(user,id,body) {
    const input = workspaceDraftInput(id,body), r = await sync(user,'put',input)
    if (r.draft_id !== input.p_draft_id || !validVersion(r.version) || ![input.p_expected_version,input.p_expected_version+1].includes(r.version)) throw workspaceUnavailable()
    return {ok:true,draft_id:r.draft_id,version:r.version,replayed:r.replayed===true,unchanged:r.unchanged===true}
  }
  async function discard(user,id,body) {
    const r = await sync(user,'discard',workspaceDiscardInput(id,body))
    if (r.discarded !== true) throw workspaceUnavailable()
    return {ok:true,discarded:true}
  }
  return {get,find,list,put,discard}
}
export const workspaceDrafts = createWorkspaceDraftService()

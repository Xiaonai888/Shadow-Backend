import { bodyObject, invalid, uuid, integer, string, choice, visibility, revision, page } from './policy.js'
export const WORKSPACE_MAX_OPERATIONS = 500
export const WORKSPACE_MAX_OPERATION_BYTES = 262144
export const workspaceEnabled = () => process.env.CHARACTER_RELATIONSHIP_WORKSPACE_ENABLED === 'true'
const maxVersion = Number.MAX_SAFE_INTEGER
const actionFields = Object.freeze({
  add: ['character_id','anchor_id','display_name','position','label'],
  edit: ['character_id','display_name'],
  remove: ['character_id'],
  connect: ['character_id','anchor_id','position','label'],
  edit_connection: ['character_id','anchor_id','label'],
  disconnect: ['character_id','anchor_id'],
  move: ['character_id','anchor_id','position','label','replace_source_id','include_branch'],
  swap_order: ['character_id','anchor_id'],
  relocate: ['character_id','scope','target_level','allow_edge_changes'],
})
function exact(body, fields) {
  const b = bodyObject(body)
  if (Object.keys(b).some(k => !fields.includes(k))) throw invalid()
  return b
}
export function workspaceOperations(value) {
  if (!Array.isArray(value) || value.length > WORKSPACE_MAX_OPERATIONS) throw invalid()
  // Bound input as well as the normalized representation; keep unknown fields out of SQL.
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > WORKSPACE_MAX_OPERATION_BYTES) throw invalid()
  const result = value.map(raw => {
    const b = bodyObject(raw)
    if (typeof b.action !== 'string' || !Object.hasOwn(actionFields, b.action)) throw invalid()
    exact(b, ['action', ...actionFields[b.action]])
    const action = b.action, character_id = uuid(b.character_id)
    const op = { action, character_id }
    // Position edits are staged in the existing draft log, not written directly.
    if (action === 'swap_order') {
      op.anchor_id = uuid(b.anchor_id)
      if (op.anchor_id === character_id) throw invalid()
      return op
    }
    if (action === 'relocate') {
      op.scope = choice(b.scope, ['character','branch','level'])
      op.target_level = integer(b.target_level, 0, 9999)
      if (b.allow_edge_changes !== undefined && typeof b.allow_edge_changes !== 'boolean') throw invalid()
      op.allow_edge_changes = b.allow_edge_changes ?? false
      return op
    }
    if (action === 'add' || action === 'edit') op.display_name = string(b.display_name, 200)
    if (action === 'add' || ['connect','edit_connection','disconnect','move'].includes(action)) {
      const anchor = uuid(b.anchor_id, action === 'add')
      if (anchor === character_id) throw invalid()
      if (anchor) op.anchor_id = anchor
      if (['connect','move'].includes(action) || (action === 'add' && anchor)) op.position = choice(b.position, ['same','below'])
      if (['connect','move','edit_connection'].includes(action) || (action === 'add' && anchor)) op.label = string(b.label, 100)
      if (action === 'add' && !anchor && (b.position != null || b.label != null)) throw invalid()
    }
    if (action === 'move') {
      if (b.replace_source_id != null) {
        op.replace_source_id = uuid(b.replace_source_id)
        if (op.replace_source_id === character_id) throw invalid()
      }
      if (b.include_branch !== undefined && typeof b.include_branch !== 'boolean') throw invalid()
      op.include_branch = b.include_branch ?? true
    }
    return op
  })
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > WORKSPACE_MAX_OPERATION_BYTES) throw invalid()
  return result
}
export function workspaceDraftInput(id, body) {
  const b = exact(body, ['structure_id','base_revision','expected_version','name','cover_id','operations'])
  const structure = uuid(b.structure_id, true)
  const base = b.base_revision == null ? null : revision(b.base_revision)
  if ((structure === null) !== (base === null)) throw invalid()
  return { p_draft_id: uuid(id), p_structure_id: structure, p_base_revision: base,
    p_expected_version: integer(b.expected_version, 0, maxVersion - 1),
    p_name: string(b.name, 200, true), p_cover_id: uuid(b.cover_id, true),
    p_operations: workspaceOperations(b.operations) }
}
export function workspacePublishInput(id, body) {
  const b = exact(body, ['expected_version','request_id','visibility'])
  return { p_draft_id: uuid(id), p_expected_version: integer(b.expected_version, 1, maxVersion),
    p_request_id: uuid(b.request_id), p_visibility: visibility(b.visibility) }
}
export const workspaceDiscardInput = (id, body) => ({ p_draft_id: uuid(id), p_expected_version: integer(exact(body,['expected_version']).expected_version, 1, maxVersion) })
export const workspaceDraftPage = query => page(query?.page, 10)
export function workspaceStructureIds(value) {
  if (!Array.isArray(value) || value.length > 10) throw invalid()
  return [...new Set(value.map(id => uuid(id)))]
}

import { bodyObject, integer, invalid, page, position, revision, string, uuid } from './policy.js'
import { boundedItems, relationshipRpc } from './rpc.js'
import { grantMemberProfiles } from './graph.service.js'
const call = (user, id, action, args = {}) => relationshipRpc('cr_members_v1', user, { p_structure_id: uuid(id), p_action: action, ...args })
const version = b => ({ p_revision: revision(b.revision) })
const edge = b => ({ p_anchor_id: uuid(b.anchor_id), p_position: position(b.position), p_label: string(b.label, 100) })
export async function listMembers(user, id, query = {}) {
  const result = await call(user, id, 'list', { p_page: page(query.page, 500) })
  return { ...result, items: await grantMemberProfiles(boundedItems(result, 20)) }
}
export async function listConnections(user, id, characterId) {
  const result = await call(user, id, 'connections', { p_character_id: uuid(characterId) })
  boundedItems(result, 100)
  return result
}
export function addMember(user, id, input) {
  const b = bodyObject(input)
  if (b.anchor_id == null && (b.position != null || b.label != null)) throw invalid()
  return call(user, id, 'add', { ...version(b), p_character_id: uuid(b.character_id), p_display_name: string(b.display_name, 200), ...(b.anchor_id == null ? {} : edge(b)) })
}
export function editMember(user, id, characterId, input) {
  const b = bodyObject(input)
  return call(user, id, 'edit', { ...version(b), p_character_id: uuid(characterId), p_display_name: string(b.display_name, 200), ...(b.level == null ? {} : { p_level: integer(b.level, 0, 9999) }) })
}
export function removeMember(user, id, characterId, input) {
  return call(user, id, 'remove', { ...version(bodyObject(input)), p_character_id: uuid(characterId) })
}
export function connectMember(user, id, input) {
  const b = bodyObject(input)
  return call(user, id, 'connect', { ...version(b), ...edge(b), p_character_id: uuid(b.character_id) })
}
export function editConnection(user, id, connectionId, input) {
  const b = bodyObject(input)
  return call(user, id, 'edit_connection', { ...version(b), p_connection_id: uuid(connectionId), p_label: string(b.label, 100) })
}
export function disconnectMember(user, id, connectionId, input) {
  return call(user, id, 'disconnect', { ...version(bodyObject(input)), p_connection_id: uuid(connectionId) })
}
export function moveBranch(user, id, characterId, input) {
  const b = bodyObject(input)
  if (b.include_branch != null && typeof b.include_branch !== 'boolean') throw invalid()
  return relationshipRpc('cr_move_branch_v1', user, { p_structure_id: uuid(id), p_character_id: uuid(characterId), ...edge(b), ...version(b), p_replace_connection_id: uuid(b.replace_connection_id, true), p_include_branch: b.include_branch ?? true })
}

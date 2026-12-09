import { bodyObject, page, revision, string, uuid, visibility } from './policy.js'
import { boundedItems, relationshipRpc } from './rpc.js'
const call = (user, action, args = {}) => relationshipRpc('cr_structures_v1', user, { p_action: action, ...args })
export async function listStructures(user, query = {}) {
  const result = await call(user, 'list', { p_page: page(query.page, 1000) })
  boundedItems(result, 10)
  return result
}
export const getStructure = (user, id) => call(user, 'get', { p_id: uuid(id) })
export function createStructure(user, input) {
  const b = bodyObject(input)
  return call(user, 'create', { p_request_id: uuid(b.request_id), p_name: string(b.name, 200), p_visibility: visibility(b.visibility ?? 'private') })
}
export function updateStructure(user, id, input) {
  const b = bodyObject(input)
  return call(user, 'update', { p_id: uuid(id), p_revision: revision(b.revision), p_name: string(b.name, 200), p_visibility: visibility(b.visibility) })
}
export function deleteStructure(user, id, input) {
  const b = bodyObject(input)
  return call(user, 'delete', { p_id: uuid(id), p_revision: revision(b.revision) })
}

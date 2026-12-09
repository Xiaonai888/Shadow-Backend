import { bodyObject, page, string, uuid } from './policy.js'
import { boundedItems, relationshipRpc } from './rpc.js'
const call = (user, action, args = {}) => relationshipRpc('cr_labels_v1', user, { p_action: action, ...args })
export async function listLabels(user, query = {}) {
  const result = await call(user, 'list', { p_search: string(query.search ?? '', 100, true), p_page: page(query.page, 10) })
  boundedItems(result, 10)
  return result
}
export const addLabel = (user, input) => call(user, 'add', { p_label: string(bodyObject(input).label, 100) })
export const editLabel = (user, id, input) => call(user, 'edit', { p_id: uuid(id), p_label: string(bodyObject(input).label, 100) })
export const deleteLabel = (user, id) => call(user, 'delete', { p_id: uuid(id) })

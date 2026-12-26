export function validateTrashPage(data) {
  if (data?.ok !== true || !Array.isArray(data.items) || data.items.length > 20 || typeof data.has_more !== 'boolean') throw new Error('Invalid Trash response.')
  return data
}
export function trashAction(id, action, deletedAt) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !['restore','hide'].includes(action) || typeof deletedAt !== 'string' || !Number.isFinite(Date.parse(deletedAt))) throw new Error('Invalid Trash operation.')
  return { path: `/trash/${id}/${action}`, body: { deleted_at: deletedAt } }
}

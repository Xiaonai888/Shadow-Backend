import { supabase } from '../config/supabase.js'

export class PublishAdminMessageInputError extends Error {}

function ownerId(admin) {
  if (admin?.role !== 'owner' || !admin.admin_id) throw new PublishAdminMessageInputError('Owner access required')
  return String(admin.admin_id)
}

export async function listStoryPublishAdminMessages(admin, query = {}) {
  const id = ownerId(admin)
  const rawPage = query.page === undefined ? '1' : query.page
  const filter = query.filter === undefined ? 'all' : query.filter
  if (typeof rawPage !== 'string' || !/^[1-9]\d{0,2}$/.test(rawPage) || Number(rawPage) > 100 || !['all', 'unread'].includes(filter)) {
    throw new PublishAdminMessageInputError('Invalid inbox filters')
  }
  const { data, error } = await supabase.rpc('get_story_publish_admin_messages_v1', {
    p_admin_id: id,
    p_page: Number(rawPage),
    p_unread_only: filter === 'unread',
  })
  if (error) throw error
  if (!data || !Array.isArray(data.messages)) throw new Error('Invalid inbox response')
  return data
}

export async function markStoryPublishAdminMessageRead(admin, alertId) {
  const id = ownerId(admin)
  if (typeof alertId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(alertId)) {
    throw new PublishAdminMessageInputError('Invalid alert ID')
  }
  const { data, error } = await supabase.rpc('mark_story_publish_admin_message_read_v1', {
    p_admin_id: id,
    p_alert_id: alertId,
  })
  if (error) throw error
  return data === true
}

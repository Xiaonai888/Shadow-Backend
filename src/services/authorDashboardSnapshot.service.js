import { supabase } from '../config/supabase.js'

export async function readAuthorDashboardSnapshot({ userId, authorPageId, startKey, endKey, db = supabase }) {
  const { data, error } = await db.rpc('shadow_author_dashboard_snapshot_v1', {
    p_user_id: userId,
    p_author_page_id: authorPageId,
    p_start_date: startKey,
    p_end_date: endKey,
  })

  if (error) throw error

  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!object(data) || String(data.author_page_id) !== String(authorPageId) ||
    !object(data.summary) ||
    !Array.isArray(data.analytics) || data.analytics.length > 1000 ||
    !Array.isArray(data.top_stories) || data.top_stories.length > 5 ||
    !(data.latest_post === null || object(data.latest_post)) ||
    !Array.isArray(data.recent_comments) || data.recent_comments.length > 3 ||
    !Array.isArray(data.notifications) || data.notifications.length > 5 ||
    !Number.isSafeInteger(data.unread_updates) || data.unread_updates < 0) {
    throw new Error('Invalid author dashboard snapshot')
  }

  return [
    { data: [data.summary], error: null },
    { data: data.analytics, error: null },
    { data: data.top_stories, error: null },
    { data: data.latest_post, error: null },
    { data: data.recent_comments, error: null },
    { data: data.notifications, error: null },
    { count: data.unread_updates, error: null },
  ]
}

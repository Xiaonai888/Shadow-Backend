import { supabase } from '../config/supabase.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function readChatConversationSummaryBatch(userId, participants, { db = supabase } = {}) {
  if (!UUID.test(String(userId || '')) || !Array.isArray(participants) || participants.length > 50) {
    throw new TypeError('Invalid chat summary request')
  }

  const expected = new Map()
  for (const participant of participants) {
    const id = String(participant?.id || '')
    const conversationId = String(participant?.conversation_id || '')
    if (!UUID.test(id) || !UUID.test(conversationId) || String(participant.user_id) !== String(userId)) {
      throw new Error('Invalid chat summary participant')
    }
    expected.set(id, conversationId)
  }

  const result = new Map()
  if (!expected.size) return result

  const { data, error } = await db.rpc('shadow_chat_conversation_summary_batch_v1', {
    p_user_id: userId,
    p_participant_ids: [...expected.keys()],
  })
  if (error) throw error
  if (!Array.isArray(data) || data.length !== expected.size) {
    throw new Error('Chat summary membership changed during read')
  }

  for (const row of data) {
    const id = String(row?.participant_id || '')
    if (!expected.has(id) || expected.get(id) !== String(row.conversation_id) || result.has(id) ||
        !Number.isSafeInteger(row.unread_count) || row.unread_count < 0 ||
        !Number.isSafeInteger(row.member_count) || row.member_count < 0) {
      throw new Error('Invalid chat summary response')
    }
    const message = row.latest_message
    if (message !== null && (!message || !UUID.test(String(message.id || '')) ||
        String(message.conversation_id) !== expected.get(id) ||
        message.is_deleted !== Boolean(message.deleted_at))) {
      throw new Error('Invalid latest chat message')
    }
    if (message?.is_deleted && (message.body !== '' ||
        ['attachment_url', 'attachment_name', 'attachment_mime', 'attachment_size', 'attachment_kind']
          .some(key => message[key] !== null))) {
      throw new Error('Deleted chat message was not redacted')
    }
    result.set(id, {
      latestMessage: message ? {
        ...message,
        body: message.body || '',
        attachment_url: message.attachment_url || null,
        attachment_name: message.attachment_name || null,
        attachment_mime: message.attachment_mime || null,
        attachment_size: message.attachment_size || null,
        attachment_kind: message.attachment_kind || null,
      } : null,
      unreadCount: row.unread_count,
      memberCount: row.member_count,
    })
  }
  return result
}

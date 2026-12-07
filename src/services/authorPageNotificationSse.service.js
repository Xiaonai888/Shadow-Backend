const clientsByUserId = new Map()
const HEARTBEAT_INTERVAL_MS = 25000

let heartbeatTimer = null

function cleanUserId(value) {
  return String(value || '').trim()
}

function writeFrame(userId, res, frame) {
  if (!res || res.writableEnded || res.destroyed) {
    removeDeadClient(userId, res)
    return false
  }
  try {
    if (res.write(frame)) return true
  } catch {}
  removeDeadClient(userId, res)
  if (!res.destroyed && !res.writableEnded) res.destroy()
  return false
}

function writeEvent(userId, res, eventName, payload) {
  let frame
  try {
    frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`
  } catch {
    return false
  }
  return writeFrame(userId, res, frame)
}

function removeDeadClient(userId, res) {
  const clients = clientsByUserId.get(userId)

  if (!clients) return

  clients.delete(res)

  if (!clients.size) {
    clientsByUserId.delete(userId)
  }

  if (!clientsByUserId.size && heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

function startHeartbeat() {
  if (heartbeatTimer) return

  heartbeatTimer = setInterval(() => {
    for (const [userId, clients] of clientsByUserId) {
      for (const res of clients) {
        writeFrame(userId, res, ': heartbeat\n\n')
      }
    }
  }, HEARTBEAT_INTERVAL_MS)

  heartbeatTimer.unref?.()
}

export function subscribeAuthorPageNotificationSse(
  userId,
  res
) {
  const cleanId = cleanUserId(userId)

  if (!cleanId || !res || res.writableEnded || res.destroyed) {
    return () => {}
  }

  let clients = clientsByUserId.get(cleanId)

  if (!clients) {
    clients = new Set()
    clientsByUserId.set(cleanId, clients)
  }

  clients.add(res)
  let closed = false
  const unsubscribe = () => {
    if (closed) return
    closed = true
    res.off('close', unsubscribe)
    res.off('error', unsubscribe)
    removeDeadClient(cleanId, res)
  }
  // Also follow the response lifecycle, not only the request lifecycle.
  res.once('close', unsubscribe)
  res.once('error', unsubscribe)
  startHeartbeat()

  if (!writeEvent(cleanId, res, 'connected', { ok: true })) unsubscribe()

  return unsubscribe
}

export function publishAuthorPageNotificationCreated({
  userId,
  notification,
}) {
  const cleanId = cleanUserId(userId)
  const clients = clientsByUserId.get(cleanId)

  if (!cleanId || !clients?.size) {
    return 0
  }

  let delivered = 0

  for (const res of clients) {
    const sent = writeEvent(
      cleanId,
      res,
      'author-page-notification',
      {
        action: 'created',
        unread_delta: 1,
        notification:
          notification || null,
      }
    )

    if (sent) {
      delivered += 1
    }
  }

  return delivered
}

export function publishAuthorStoryStatsChanged({
  userId,
  storyId,
  stat,
  delta,
}) {
  const cleanId = cleanUserId(userId)
  const cleanStoryId = String(storyId || '').trim()
  const cleanStat = String(stat || '').trim()
  const cleanDelta = Number(delta)

  if (
    !cleanId ||
    !cleanStoryId ||
    !['views', 'likes'].includes(cleanStat) ||
    ![1, -1].includes(cleanDelta)
  ) {
    return 0
  }

  const clients = clientsByUserId.get(cleanId)
  if (!clients?.size) return 0

  let delivered = 0

  for (const res of clients) {
    if (writeEvent(cleanId, res, 'author-story-stats', {
      story_id: cleanStoryId,
      stat: cleanStat,
      delta: cleanDelta,
    })) {
      delivered += 1
    }
  }

  return delivered
}

const clients = new Set()

const HEARTBEAT_INTERVAL_MS = 25000
let heartbeatTimer = null

function stopHeartbeatIfIdle() {
  if (clients.size > 0 || !heartbeatTimer) return

  clearInterval(heartbeatTimer)
  heartbeatTimer = null
}

function removeClient(res) {
  clients.delete(res)
  stopHeartbeatIfIdle()
}

// Do not enqueue more SSE data on a closed or backpressured socket.
// The client can reconnect and recover using the existing retry/refresh flow.
function writeFrame(res, frame) {
  if (res.writableEnded || res.destroyed) {
    removeClient(res)
    return false
  }
  try {
    if (res.write(frame)) return true
  } catch {}
  removeClient(res)
  if (!res.destroyed && !res.writableEnded) res.destroy()
  return false
}

function writeEvent(res, event, payload) {
  return writeFrame(res, `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
}

function startHeartbeat() {
  if (heartbeatTimer) return

  heartbeatTimer = setInterval(() => {
    for (const res of clients) writeFrame(res, ': heartbeat\n\n')
  }, HEARTBEAT_INTERVAL_MS)

  heartbeatTimer.unref?.()
}

export function addWorkRealtimeClient(res) {
  if (res.writableEnded || res.destroyed) return () => {}
  clients.add(res)
  startHeartbeat()

  return () => {
    removeClient(res)
  }
}

export function publishWorkRealtimeEvent(type, incident) {
  if (!clients.size) return

  const payload = {
    type,
    incident,
    emitted_at: new Date().toISOString(),
  }

  // Serialize once for all clients, not once per connection.
  let frame
  try {
    frame = `event: work-incident\ndata: ${JSON.stringify(payload)}\n\n`
  } catch {
    return
  }
  for (const res of clients) writeFrame(res, frame)
}

export function sendWorkRealtimeReady(res) {
  try {
    if (!writeFrame(res, 'retry: 5000\n')) return
    writeEvent(res, 'ready', {
      ok: true,
      connected_at: new Date().toISOString(),
    })
  } catch {
    removeClient(res)
    if (!res.destroyed && !res.writableEnded) res.destroy()
  }
}

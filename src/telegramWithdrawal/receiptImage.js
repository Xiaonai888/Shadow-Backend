const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
export function validateReceipt(file, maxBytes = 20 * 1024 * 1024) {
  if (!file || !TYPES.has(file.type) || !Number.isFinite(file.size) || file.size < 100 || file.size > maxBytes) {
    throw Error('Choose a readable PNG, JPG or WebP receipt within 20 MB.')
  }
  return file
}
function canvasBlob(canvas, type, quality) { return new Promise(resolve => canvas.toBlob(resolve, type, quality)) }
async function dimensions(file) {
  if (typeof createImageBitmap === 'function') {
    try { const b = await createImageBitmap(file); const size = [b.width, b.height]; b.close(); return size }
    catch { /* Older iOS fallback below. */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url })
    return [img.naturalWidth, img.naturalHeight]
  } finally { URL.revokeObjectURL(url) }
}
async function draw(canvas, file) {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('Receipt compression unavailable.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (typeof createImageBitmap === 'function') {
    try {
      const b = await createImageBitmap(file)
      try { ctx.drawImage(b, 0, 0, canvas.width, canvas.height); return }
      finally { b.close() }
    } catch { /* iOS HTMLImageElement fallback. */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url })
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  } finally { URL.revokeObjectURL(url) }
}
export async function compressReceipt(file, { maxEdge = 2400, maxBytes = 2 * 1024 * 1024 } = {}) {
  validateReceipt(file)
  if (file.size <= maxBytes) return file
  const [w, h] = await dimensions(file)
  if (!w || !h || w * h > 60_000_000) throw Error('Receipt dimensions unsupported.')
  const scale = Math.min(1, maxEdge / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  await draw(canvas, file)
  for (const quality of [0.94, 0.86, 0.78, 0.67, 0.55]) {
    const blob = await canvasBlob(canvas, 'image/jpeg', quality)
    if (blob?.size >= 100 && blob.size <= maxBytes) return new File([blob], 'withdrawal-receipt.jpg', { type: 'image/jpeg' })
  }
  throw Error('Receipt too large. Choose a smaller readable image.')
}
// The existing backend creates a short-lived, private R2 presigned PUT URL.
export async function uploadReceiptDirect(file, { prepare, finalize, fetchImpl = fetch } = {}) {
  validateReceipt(file, 2 * 1024 * 1024)
  if (typeof prepare !== 'function' || typeof finalize !== 'function') throw Error('Receipt uploader unavailable.')
  const ticket = await prepare({ mime_type: file.type, file_size: file.size })
  if (ticket?.already_saved && ticket.receipt_path) return ticket
  const url = new URL(ticket?.upload_url || '')
  if (url.protocol !== 'https:' || url.username || url.password ||
      !/^[a-z0-9-]+\.r2\.cloudflarestorage\.com$/i.test(url.hostname) ||
      typeof ticket.upload_token !== 'string' || !ticket.upload_token) throw Error('Invalid direct receipt upload destination.')
  const response = await fetchImpl(url.href, {
    method: 'PUT', credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': file.type }, body: file,
  })
  if (!response.ok) throw Error(`Receipt upload failed (${response.status}). Retry saving the receipt; do not transfer again.`)
  return finalize({ upload_token: ticket.upload_token, original_file_name: file.name || 'receipt.jpg' })
}

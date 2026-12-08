const PUBLIC_ERRORS = Object.freeze({
  EXTERNAL_SCAN_DISABLED: 503, EXTERNAL_SCAN_CONFIG_INVALID: 503,
  EXTERNAL_SCAN_BODY_INVALID: 400, EXTERNAL_SCAN_AUTH_FAILED: 401,
  EXTERNAL_SCAN_PAYLOAD_INVALID: 400, EXTERNAL_SCAN_BUSY: 503,
  EXTERNAL_SCAN_STORAGE_FAILED: 503,
})
export function createSecurityReportExternalController(ingest) {
  if (typeof ingest?.ingest !== 'function') throw new TypeError('Scanner ingest required')
  return async function externalScan(req, res) {
    try {
      if (!Buffer.isBuffer(req.body)) return res.status(400).json({ ok: false, code: 'EXTERNAL_SCAN_BODY_INVALID' })
      const result = await ingest.ingest({ repo: req.get('x-shadow-scan-repo'), timestamp: req.get('x-shadow-scan-timestamp'), signature: req.get('x-shadow-scan-signature'), rawBody: req.body })
      return res.status(result.inserted ? 201 : 200).json({ ok: true, id: result.id, inserted: result.inserted, status: result.status })
    } catch (error) {
      // Only predefined error codes, never headers, secrets, request body or stack.
      const code = Object.hasOwn(PUBLIC_ERRORS, error?.code) ? error.code : 'EXTERNAL_SCAN_UNAVAILABLE'
      const status = PUBLIC_ERRORS[code] ?? 503
      if (status === 503) res.set('Retry-After', '30')
      return res.status(status).json({ ok: false, code })
    }
  }
}

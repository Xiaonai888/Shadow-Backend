// Reader/author browser identity. This is NOT an authentication credential.
// Never create a replacement key on the server when the client key is invalid.
const DEVICE_KEY_RE = /^[a-f0-9]{64}$/
export const READER_DEVICE_KEY_INVALID = 'READER_DEVICE_KEY_INVALID'
export const READER_DEVICE_KEY_MESSAGE = 'Unable to identify this browser. Refresh the page and try again. / មិនអាចសម្គាល់កម្មវិធីរុករកនេះបានទេ។ សូមផ្ទុកទំព័រឡើងវិញ ហើយព្យាយាមម្តងទៀត។'

export function isReaderDeviceKey(value) {
  return typeof value === 'string' && DEVICE_KEY_RE.test(value)
}

export function requireReaderDeviceKeyValue(value) {
  if (isReaderDeviceKey(value)) return value
  const error = new Error(READER_DEVICE_KEY_MESSAGE)
  error.code = READER_DEVICE_KEY_INVALID
  throw error
}

// Run after rate limits but before account creation, login or OTP side effects.
export function requireReaderDeviceKey(req, res, next) {
  if (!isReaderDeviceKey(req.body?.deviceKey)) {
    return res.status(400).json({
      ok: false,
      code: READER_DEVICE_KEY_INVALID,
      message: READER_DEVICE_KEY_MESSAGE,
    })
  }
  return next()
}

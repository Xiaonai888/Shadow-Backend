// Keep request validation aligned with SQL batches 01–02.
export const failure = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode })
export const invalid = () => failure('CR_INVALID_PAYLOAD', 'Invalid relationship data.')
export function userId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) throw failure('CR_LOGIN_REQUIRED', 'Please sign in.', 401)
  return value
}
export function uuid(value, optional = false) {
  if (optional && value == null) return null
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw invalid()
  return value.toLowerCase()
}
export function choice(value, values) {
  if (!values.includes(value)) throw invalid()
  return value
}
export function string(value, max, allowEmpty = false) {
  if (typeof value !== 'string') throw invalid()
  const clean = value.trim()
  if ((!allowEmpty && !clean) || Array.from(clean).length > max || clean.includes('\0')) throw invalid()
  return clean
}
export function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid()
  return value
}
export function page(value, max) {
  if (value == null) return 1
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) value = Number(value)
  return integer(value, 1, max)
}
export const revision = value => integer(value, 0, Number.MAX_SAFE_INTEGER)
export const position = value => choice(value, ['same', 'below'])
export const visibility = value => choice(value, ['private', 'public'])
export function knownIds(value = []) {
  if (!Array.isArray(value) || value.length > 120) throw invalid()
  return [...new Set(value.map(id => uuid(id)))]
}
export function bodyObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  return value
}

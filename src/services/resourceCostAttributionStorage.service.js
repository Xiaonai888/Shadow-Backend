// Lossless storage format for resource-cost attribution rows. Public report
// objects remain version 1 with ordinary row arrays after decoding.
const FORMAT = 'attribution-columns-v1'
const FIELDS = Object.freeze([
  'feature', 'kind', 'direction', 'dependency', 'route', 'target',
  'entry_point', 'classification', 'count', 'bytes', 'errors',
])
const LABEL_COUNT = 8
const MAX_ROWS = 10000

function validValue(value, index) {
  return index < LABEL_COUNT
    ? typeof value === 'string'
    : Number.isSafeInteger(value) && value >= 0
}

export function packStoredResourceCostAttribution(attribution) {
  if (attribution?.version !== 1 || !Array.isArray(attribution.rows)) return attribution
  const rows = attribution.rows
  if (rows.length < 4 || rows.length > MAX_ROWS) return attribution
  // Preserve future or legacy fields rather than silently dropping them.
  if (!rows.every(row => row && typeof row === 'object' &&
    Object.keys(row).length === FIELDS.length && FIELDS.every((field, index) =>
      Object.hasOwn(row, field) && validValue(row[field], index)))) return attribution
  const packed = { ...attribution, rows: {
    format: FORMAT,
    values: rows.map(row => FIELDS.map(field => row[field])),
  } }
  return Buffer.byteLength(JSON.stringify(packed)) < Buffer.byteLength(JSON.stringify(attribution))
    ? packed : attribution
}

export function unpackStoredResourceCostAttribution(attribution) {
  if (attribution?.version !== 1 || Array.isArray(attribution.rows)) return attribution
  const rows = attribution.rows
  if (rows?.format !== FORMAT) return attribution
  if (!Array.isArray(rows.values) || rows.values.length > MAX_ROWS ||
      !rows.values.every(values => Array.isArray(values) && values.length === FIELDS.length &&
        FIELDS.every((_, index) => validValue(values[index], index)))) {
    throw new Error('Invalid stored resource cost attribution rows.')
  }
  return { ...attribution, rows: rows.values.map(values =>
    Object.fromEntries(FIELDS.map((field, index) => [field, values[index]]))) }
}

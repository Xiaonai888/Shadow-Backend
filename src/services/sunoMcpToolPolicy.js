// Security boundary for owner-approved Suno MCP tools.
// Intentionally does not invent provider tool input schemas or media URLs.
export const SUNO_ACCOUNT_ALLOWED_TOOLS = Object.freeze([
  'account-me',
  'library-search',
  'audio-retrieve',
  'audio-download',
  'visuals-download',
])
const ALLOWED = new Set(SUNO_ACCOUNT_ALLOWED_TOOLS)

export class SunoAccountError extends Error {
  constructor(code, httpStatus = 400) {
    super(code)
    this.name = 'SunoAccountError'
    this.code = code
    this.httpStatus = httpStatus
  }
}

export function safeSunoToolName(value) {
  if (typeof value !== 'string' || !ALLOWED.has(value)) {
    throw new SunoAccountError('SUNO_TOOL_NOT_ALLOWED', 403)
  }
  return value
}

export function listAllowedSunoTools(input) {
  if (!Array.isArray(input)) throw new SunoAccountError('SUNO_TOOLS_INVALID')
  const seen = new Set()
  const tools = []
  for (const tool of input.slice(0, 100)) {
    if (!tool || !ALLOWED.has(tool.name) || seen.has(tool.name)) continue
    // Do not trust provider descriptions as instructions to the application.
    const schema = tool.inputSchema
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) ||
        schema.type !== 'object') continue
    seen.add(tool.name)
    tools.push(Object.freeze({name:tool.name, inputSchema: structuredClone(schema)}))
  }
  return tools
}

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
const plainObject = value => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

function assertValue(value, schema, depth=0) {
  if (depth > 8) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_DEPTH')
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new SunoAccountError('SUNO_TOOL_SCHEMA_INVALID')
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(candidate=>candidate===value))
    throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
  if (schema.type === 'string') {
    if (typeof value !== 'string' || value.length > 2048 || (schema.maxLength !== undefined && value.length > schema.maxLength) ||
       (schema.minLength !== undefined && value.length < schema.minLength)) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
    if (schema.format === 'uri' || schema.format === 'url') {
      let url
      try { url = new URL(value) } catch { throw new SunoAccountError('SUNO_TOOL_URL_INVALID') }
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
          !(url.hostname === 'suno.com' || url.hostname.endsWith('.suno.com')))
        throw new SunoAccountError('SUNO_TOOL_URL_NOT_ALLOWED')
    }
  } else if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
       (schema.type === 'integer' && !Number.isInteger(value)) ||
       (schema.minimum !== undefined && value < schema.minimum) ||
       (schema.maximum !== undefined && value > schema.maximum)) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length > 50 || !schema.items) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
    value.forEach(item=>assertValue(item, schema.items, depth+1))
  } else if (schema.type === 'object') {
    if (!plainObject(value)) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
    const properties = schema.properties || {}
    const required = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) if (!hasOwn(value,key)) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_REQUIRED')
    const keys = Object.keys(value)
    if (keys.length > 40) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_TOO_LARGE')
    for (const key of keys) {
      if (['__proto__','prototype','constructor'].includes(key) || !hasOwn(properties,key))
        throw new SunoAccountError('SUNO_TOOL_ARGUMENT_UNSUPPORTED')
      assertValue(value[key], properties[key], depth+1)
    }
  } else {
    // Fail closed for $ref, unions or unspecified types until explicitly supported.
    throw new SunoAccountError('SUNO_TOOL_SCHEMA_UNSUPPORTED')
  }
}

export function validateSunoToolCall(tools, name, args) {
  safeSunoToolName(name)
  const tool = tools.find(candidate=>candidate.name === name)
  if (!tool) throw new SunoAccountError('SUNO_TOOL_NOT_DISCOVERED', 409)
  if (!plainObject(args)) throw new SunoAccountError('SUNO_TOOL_ARGUMENT_INVALID')
  const safe = structuredClone(args)
  assertValue(safe, tool.inputSchema)
  if (Buffer.byteLength(JSON.stringify(safe),'utf8') > 8192)
    throw new SunoAccountError('SUNO_TOOL_ARGUMENT_TOO_LARGE')
  return safe
}

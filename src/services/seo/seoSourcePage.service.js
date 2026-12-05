import { exactFields, parseRevisionCursor, sourceError, validSeoSourceId,
  validSeoSourceRevision, validateSeoSourceRecord, validateSeoSourceRequest } from './seoSourcePolicy.service.js'

function validateEvent(event, lower, through) {
  if (!event || !['upsert', 'remove'].includes(event.kind) ||
      !exactFields(event, event.kind === 'upsert' ? ['id','revision','kind','record'] : ['id','revision','kind']) ||
      !validSeoSourceId(event.id) || !validSeoSourceRevision(event.revision) ||
      event.revision <= lower || event.revision > through) throw sourceError('SEO_SOURCE_EVENT_INVALID')
  if (event.kind === 'remove') return Object.freeze({ id: event.id, revision: event.revision, kind: 'remove' })
  const record = validateSeoSourceRecord(event.record)
  if (record.id !== event.id) throw sourceError('SEO_SOURCE_EVENT_ID_MISMATCH')
  return Object.freeze({ id: event.id, revision: event.revision, kind: 'upsert', record })
}

// A page is accepted only if the database explicitly certifies one fixed revision.
// This validation is necessary but cannot substitute for transaction-safe SQL.
export function validateSeoSourcePage(input, raw) {
  const req = validateSeoSourceRequest(input)
  if (!exactFields(raw, ['through','items','complete','nextCursor']) ||
      !validSeoSourceRevision(raw.through) || raw.through < req.from ||
      (req.through !== null && raw.through !== req.through) ||
      !Array.isArray(raw.items) || raw.items.length > req.limit ||
      typeof raw.complete !== 'boolean') throw sourceError('SEO_SOURCE_PAGE_INVALID')
  let last = req.mode === 'full' ? (req.cursor || '') : (req.cursor === null ? req.from : parseRevisionCursor(req.cursor))
  const items = []
  for (const item of raw.items) {
    if (req.mode === 'full') {
      const row = validateSeoSourceRecord(item)
      if (row.id <= last) throw sourceError('SEO_SOURCE_PAGE_ORDER_INVALID')
      last = row.id
      items.push(row)
    } else {
      const event = validateEvent(item, last, raw.through)
      last = event.revision
      items.push(event)
    }
  }
  if (raw.complete) {
    if (raw.nextCursor !== null) throw sourceError('SEO_SOURCE_CONTINUATION_INVALID')
  } else {
    if (items.length !== req.limit || raw.nextCursor !== String(last) ||
        (req.mode === 'incremental' && last >= raw.through)) throw sourceError('SEO_SOURCE_CONTINUATION_INVALID')
  }
  return Object.freeze({ through: raw.through, items: Object.freeze(items), complete: raw.complete, nextCursor: raw.nextCursor })
}

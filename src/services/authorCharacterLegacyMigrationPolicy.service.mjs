import { createHash } from 'node:crypto'
import { parseObjectRef, REF_ORIGIN, isVerifiedWebpHeader } from '../../cloudflare/character-media/policy.mjs'
const fail = code => Object.assign(new Error(code), {code})
export function legacyMigrationRow(row, legacyBase) {
  const p = parseObjectRef(row?.url, legacyBase)
  if (!p || row.url.startsWith(REF_ORIGIN + '/') || p.key !== row.object_key || p.authorId !== String(row.author_id) || p.kind !== row.kind || !['attached','staged'].includes(row.state) || !Number.isSafeInteger(row.bytes) || row.bytes < 16 || row.bytes > p.maxBytes) throw fail('UNSAFE_MIGRATION_ROW')
  return {key:p.key, bytes:row.bytes}
}
function validate(obj, size) {
  if (!obj || !(obj.bytes instanceof Uint8Array) || obj.bytes.byteLength !== size || obj.contentType !== 'image/webp' || !isVerifiedWebpHeader(obj.bytes,size)) throw fail('INVALID_WEBP_OBJECT')
  return createHash('sha256').update(obj.bytes).digest('hex')
}
// No deletion or DB writes. Existing private objects are never overwritten.
export async function migrateLegacyRow(row, { legacyBase, readPublic, readPrivate, createPrivate, stillEligible, copy=false }) {
  const {key,bytes}=legacyMigrationRow(row,legacyBase)
  if (!(await stillEligible(row))) throw fail('ROW_CHANGED')
  const source=await readPublic(key,bytes), destination=await readPrivate(key,bytes)
  if (!source) {
    if (!destination) throw fail('MISSING_BOTH_OBJECTS')
    validate(destination,bytes)
    return 'PRIVATE_ONLY_UNVERIFIED'
  }
  const digest=validate(source,bytes)
  if (destination) {
    if (validate(destination,bytes)!==digest) throw fail('PRIVATE_CONTENT_CONFLICT')
    return 'VERIFIED_COPY'
  }
  if (!copy) return 'COPY_REQUIRED'
  if (!(await stillEligible(row))) throw fail('ROW_CHANGED')
  await createPrivate(key,source.bytes)
  const confirmed=await readPrivate(key,bytes)
  if (!confirmed || validate(confirmed,bytes)!==digest) throw fail('COPY_VERIFICATION_FAILED')
  if (!(await stillEligible(row))) throw fail('ROW_CHANGED_AFTER_COPY')
  return 'COPIED_AND_VERIFIED'
}

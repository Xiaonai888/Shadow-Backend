import { parseObjectRef, REF_ORIGIN } from '../../cloudflare/character-media/policy.mjs'

// Retired database rows are the only authority for deletion. A legacy reference
// may already have been copied to private R2 without changing the stable DB URL.
export function cleanupTargets(row, legacyBase, now = Date.now()) {
  const parsed = parseObjectRef(row?.url, legacyBase)
  if (!parsed || parsed.key !== row.object_key || parsed.authorId !== String(row.author_id) || parsed.kind !== row.kind || !Number.isFinite(Date.parse(row.lease)) || Date.parse(row.lease) <= now) {
    throw new Error('CHARACTER_CLEANUP_UNSAFE_ROW')
  }
  return { key: parsed.key, legacy: !row.url.startsWith(REF_ORIGIN + '/') }
}

export async function cleanupRetiredCharacterRow(row, { legacyBase, deletePrivate, deleteLegacy, finish, now = Date.now }) {
  const { key, legacy } = cleanupTargets(row, legacyBase, now())
  // R2 DeleteObject is idempotent. Never acknowledge before both required
  // deletions succeed. Failed or ambiguous calls leave the row for retry.
  await deletePrivate(key)
  if (legacy) await deleteLegacy(key)
  if (Date.parse(row.lease) <= now()) throw new Error('CHARACTER_CLEANUP_LEASE_EXPIRED')
  if (await finish(row) !== true) throw new Error('CHARACTER_CLEANUP_LEASE_LOST')
  return true
}

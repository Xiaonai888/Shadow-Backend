// Advisory only: the existing publish validator remains authoritative.
export function measureKnowledgeCapacity(entries, limits={entries:500,bytes:524288}) {
  if (!Array.isArray(entries) || !Number.isSafeInteger(limits.entries) || limits.entries<1 || !Number.isSafeInteger(limits.bytes) || limits.bytes<1) throw new TypeError('Invalid capacity input')
  const bytes=Buffer.byteLength(JSON.stringify(entries),'utf8')
  return {entries:entries.length,bytes,remaining_entries:Math.max(0,limits.entries-entries.length),remaining_bytes:Math.max(0,limits.bytes-bytes),capacity_ok:entries.length<=limits.entries&&bytes<=limits.bytes}
}

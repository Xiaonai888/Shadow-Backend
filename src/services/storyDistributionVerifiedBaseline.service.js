export function normalizeVerifiedBaseline(row) {
  if (!/^v1:[0-7]$/.test(row?.audience)) return null
  const i = row.unique_impressions == null ? NaN : Number(row.unique_impressions)
  const r = row.unique_qualified_reads == null ? NaN : Number(row.unique_qualified_reads)
  if (!Number.isSafeInteger(i) || !Number.isSafeInteger(r) || i<300 || r<0 || r>i) return null
  return {audience:row.audience,uniqueImpressions:i,uniqueQualifiedReads:r,complete:row.complete===true}
}

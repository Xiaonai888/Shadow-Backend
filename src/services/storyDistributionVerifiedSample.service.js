const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function normalizeVerifiedSample(row, day, storyId) {
  if (!UUID.test(storyId) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^v1:[0-7]$/.test(row?.audience)) return null
  const [i,c,r] = ['unique_impressions','unique_clicks','unique_qualified_reads'].map(k => row[k] == null ? NaN : Number(row[k]))
  if (![i,c,r].every(Number.isSafeInteger) || r<0 || r>c || c>i) return null
  return {id:`${day}:${storyId}:${row.audience}`,storyId,audience:row.audience,uniqueImpressions:i,uniqueClicks:c,uniqueQualifiedReads:r,complete:row.complete===true}
}

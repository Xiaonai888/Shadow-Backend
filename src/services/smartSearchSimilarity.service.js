// Pure, bounded title similarity. No database, network, cache or AI calls.
const MAX_QUERY_POINTS = 120
const MAX_TEXT_POINTS = 160
const OPTIONAL_KHMER_MARKS = new Set(Array.from('់៍៌៎៏័'))
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u
const KHMER = /[\u1780-\u17ff]/u

export function compactSmartSearchKey(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]/gu, '')
    .replace(/[’‘`]/g, "'")
    .toLowerCase()
}

function weight(char) {
  return OPTIONAL_KHMER_MARKS.has(char) ? 0.35 : 1
}

function maxEdits(length) {
  if (length < 4) return 0
  if (length < 8) return 1
  if (length < 12) return 1.5
  if (length < 20) return 2
  return 3
}

// Weighted optimal-string-alignment distance. Partial mode permits a free
// prefix/suffix in the target, but still charges for every missing query char.
function distance(a, b, partial = false) {
  let older = null
  let previous = new Float64Array(b.length + 1)
  if (!partial) {
    for (let j = 1; j <= b.length; j++) previous[j] = previous[j - 1] + weight(b[j - 1])
  }
  for (let i = 1; i <= a.length; i++) {
    const row = new Float64Array(b.length + 1)
    row[0] = previous[0] + weight(a[i - 1])
    for (let j = 1; j <= b.length; j++) {
      const left = a[i - 1]
      const right = b[j - 1]
      row[j] = Math.min(
        previous[j] + weight(left),
        row[j - 1] + weight(right),
        previous[j - 1] + (left === right ? 0 : Math.max(weight(left), weight(right)))
      )
      if (older && i > 1 && j > 1 && left === b[j - 2] && a[i - 2] === right) {
        row[j] = Math.min(row[j], older[j - 2] + Math.max(weight(left), weight(right)))
      }
    }
    older = previous
    previous = row
  }
  return partial ? Math.min(...previous) : previous[b.length]
}

export function scoreSmartSearchSimilarity(query, text) {
  const q = compactSmartSearchKey(query)
  const t = compactSmartSearchKey(text)
  if (!q || !t) return { score: 0, kind: 'none' }
  const a = Array.from(q)
  const b = Array.from(t)
  const letters = a.filter(char => LETTER_OR_NUMBER.test(char)).length
  if (letters < 3) return { score: 0, kind: 'none' }
  if (q === t) return { score: 980, kind: 'compact_exact' }
  // Compact prefix and contains help when whitespace differs. Do not expand
  // the old exact/prefix/contains scores or change their public API.
  if (t.startsWith(q)) return { score: 780, kind: 'compact_prefix' }
  if (t.includes(q)) return { score: 630, kind: 'compact_contains' }
  if (a.length > MAX_QUERY_POINTS || b.length > MAX_TEXT_POINTS || a.length < 4) {
    return { score: 0, kind: 'none' }
  }
  const allowed = maxEdits(a.length)
  // Length lower bound uses the cheapest possible edit, not raw length.
  if (Math.abs(a.length - b.length) * 0.35 <= allowed) {
    const d = distance(a, b)
    const similarity = 1 - d / Math.max(a.length, b.length)
    if (d > 0 && d <= allowed + 1e-9 && similarity >= 0.78) {
      return { score: Math.min(970, Math.round(1000 * similarity) - 20), kind: 'whole_fuzzy' }
    }
  }
  // Partial typo matching is intentionally limited to meaningful queries.
  // Khmer is often written without word separators; full codepoint coverage
  // avoids relying on dictionary segmentation of proper names.
  if (KHMER.test(q) && a.length >= 6 && b.length > a.length) {
    const d = distance(a, b, true)
    const similarity = 1 - d / a.length
    if (d > 0 && d <= Math.min(allowed, 1.5) + 1e-9 && similarity >= 0.82) {
      return { score: Math.min(740, Math.round(760 * similarity)), kind: 'partial_fuzzy' }
    }
  }
  return { score: 0, kind: 'none' }
}

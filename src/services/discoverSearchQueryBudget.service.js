// PostgREST expands Unicode into percent-encoded bytes. Bound the actual
// encoded filter, not the number of JavaScript characters or search terms.
// Leave room for select, joins, visibility, ordering and proxy headers.
export const DISCOVER_OR_QUERY_BUDGET = 3200
export const DISCOVER_TAG_QUERY_BUDGET = 2000

const encodedLength = (key, value) => new URLSearchParams([[key, value]]).toString().length
const safeColumn = /^[a-z_][a-z0-9_]*$/u
const safeTerm = /^[\p{L}\p{M}\p{N}\s@#&+'-]+$/u
function cleanTerms(terms) {
  return [...new Set((Array.isArray(terms) ? terms : [])
    .filter(term => typeof term === 'string' && term.trim() && term.length <= 120 && safeTerm.test(term)))]
}

// Keep exact/whole-query clauses first (same priority as existing terms).
// Drop only clauses that do not fit; never split a term or send extra requests.
// Story title fragment fallback is independent and remains unchanged.
export function buildBoundedDiscoverIlikeFilter(columns, terms) {
  const fields = [...new Set((Array.isArray(columns) ? columns : []).filter(c => typeof c === 'string' && safeColumn.test(c)))]
  const clauses = []
  for (const term of cleanTerms(terms)) {
    for (const column of fields) {
      const clause = `${column}.ilike.*${term}*`
      const next = [...clauses, clause].join(',')
      if (encodedLength('or', `(${next})`) <= DISCOVER_OR_QUERY_BUDGET) clauses.push(clause)
    }
  }
  return clauses.join(',')
}

export function boundDiscoverTagTerms(terms) {
  const selected = []
  for (const term of cleanTerms(terms)) {
    const next = [...selected, term]
    if (encodedLength('tags', `ov.{${next.join(',')}}`) <= DISCOVER_TAG_QUERY_BUDGET) selected.push(term)
  }
  return selected
}

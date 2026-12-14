import { understandAcademyMessage } from './shadowAi/academy/shadowAcademyUnderstanding.js'
import { normalizeSearchCorrection } from './searchCorrectionCache.service.js'
import { normalizeSmartSearch } from './smartSearchCore.service.js'

// Reuse the real Academy intent recognizer. Only extract explicit titles;
// never invent story titles or call the admin-only Gemini teacher.
export function suggestAcademySearchCorrection({ keyword } = {}) {
  const text = normalizeSearchCorrection(keyword)
  if (!text) return null
  let intent
  try { intent = understandAcademyMessage({ message: text }).intent } catch { return null }
  if (intent !== 'search') return null
  const explicit = /^(?:please\s+)?(?:search for|find the title)\s*[:：]?\s+(.+)$/iu.exec(text)
    || /^រកចំណងជើង\s*[:：]?\s*(.+)$/u.exec(text)
  const quoted = text.match(/[“「『《"]([^”」』》"]{2,120})[”」』》"]/gu)
  // Only a single quoted phrase may be interpreted as an explicit title.
  let candidate = explicit?.[1] || (quoted?.length === 1 ? quoted[0] : '')
  if (quoted?.length > 1) return null
  candidate = normalizeSearchCorrection(candidate.replace(/^[“「『《"]|[”」』》"]$/gu, ''))
  if (!candidate || normalizeSmartSearch(candidate) === normalizeSmartSearch(text)) return null
  return candidate
}

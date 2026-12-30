// Stage 2: isolated content-library domain model. No route, worker or AI provider is activated.
export const LANGUAGES = Object.freeze(['km', 'en', 'zh', 'ko', 'ja']);
export const INITIAL_CATEGORIES = Object.freeze([
  ['LOVE_QUOTE','Love Quotes'], ['MINI_STORY','Mini Stories'],
  ['MINI_COMIC','Mini Comics'], ['LIFE_QUESTION','Life Questions'],
  ['LIFE_PSYCHOLOGY','Life & Psychology']
].map(([id,label],sort_order)=>Object.freeze({id,label,sort_order})));
export const SOURCES = Object.freeze(['AI','MANUAL']);
export const STATES = Object.freeze(['DRAFT','READY','SCHEDULED','PUBLISHING','PUBLISHED','FAILED','ARCHIVED']);
export const MODES = Object.freeze(['AI','MANUAL','MIX']);
export const MIX_STRATEGIES = Object.freeze(['ALTERNATE','MANUAL_FIRST','AI_FIRST','RATIO']);
export const SCHEDULE_MODES = Object.freeze(['SINGLE','DAILY','INTERVAL','WEEKLY']);
export const slugPattern = /^[A-Z][A-Z0-9_]{1,39}$/;
export function libraryScope({language,categoryId,source}={}) {
  return LANGUAGES.includes(language) && typeof categoryId==='string' && slugPattern.test(categoryId) && SOURCES.includes(source);
}
export function normalizeCategory(input={}) {
  if(!input || typeof input!=='object' || Array.isArray(input)) throw new TypeError('AIC_CATEGORY_INVALID');
  const id=String(input.id||'').trim().toUpperCase();
  const label=String(input.label||'').trim();
  if(!slugPattern.test(id) || !label || [...label].length>80 || /[\x00-\x1f\x7f]/.test(label)) throw new TypeError('AIC_CATEGORY_INVALID');
  return Object.freeze({id,label});
}

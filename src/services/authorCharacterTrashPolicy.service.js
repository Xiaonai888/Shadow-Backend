export function trashFailure(error) {
  const codes = {CHARACTER_AUTHOR_REQUIRED:403, CHARACTER_ACCOUNT_CONFLICT:409, CHARACTER_NOT_FOUND:404, CHARACTER_TRASH_NOT_FOUND:404, CHARACTER_TRASH_STALE:409, CHARACTER_QUOTA_FULL:409, CHARACTER_TRASH_MEDIA_MISSING:409, CHARACTER_TRASH_INVALID_ACTION:400};
  const code = error?.message;
  if (Object.hasOwn(codes, code)) return Object.assign(new Error(code), {code,statusCode:codes[code]});
  return Object.assign(new Error('Character trash request failed.'), {code:'CHARACTER_TRASH_SERVICE_ERROR',statusCode:503});
}
export function trashPage(value, fallback, max) {
  if(value == null) return fallback;
  if(!/^\d+$/.test(String(value)) || Array.isArray(value)) throw Object.assign(new Error('Invalid pagination.'),{code:'CHARACTER_TRASH_INVALID_PAGE',statusCode:400});
  return Math.max(1,Math.min(max,Number(value)));
}
export function deletionGeneration(body) {
  const value=body?.deleted_at;
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw Object.assign(new Error('Refresh Trash and retry.'),{code:'CHARACTER_TRASH_STALE',statusCode:409});
  return value;
}

export function metaDiagnosticReason(code, error) {
  if (code !== 'SOCIAL_META_REQUEST_FAILED') {
    return code;
  }

  const number = (value, max) =>
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
      ? String(value)
      : 'UNKNOWN';

  const status = number(error?.status, 599);
  const metaCode = number(error?.metaCode, 2147483647);
  const subcode = number(error?.metaSubcode, 2147483647);

  return `${code}:HTTP_${status}:META_${metaCode}:SUB_${subcode}`;
}

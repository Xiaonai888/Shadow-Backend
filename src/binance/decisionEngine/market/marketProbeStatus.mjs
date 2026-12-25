export function classifyMarketHttp(status) {
  if (status === 451 || status === 403) return 'ACCESS_BLOCKED';
  if (status === 429 || status === 418) return 'RATE_LIMITED';
  if (status >= 500 && status <= 599) return 'UPSTREAM_UNAVAILABLE';
  if (status >= 200 && status < 300) return 'HTTP_OK';
  return 'HTTP_REJECTED';
}

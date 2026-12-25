// Exact decimal arithmetic for demo protection, maximum 16 fractional digits.
export const PROTECTION_SCALE = 10n ** 16n;
export function parseProtectionDecimal(value, {allowZero = false} = {}) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,16})?$/.test(value)) throw new Error('INVALID_DECIMAL');
  const [whole, fractional = ''] = value.split('.');
  const result = BigInt(whole) * PROTECTION_SCALE + BigInt(fractional.padEnd(16, '0'));
  if (!allowZero && result === 0n) throw new Error('ZERO_DECIMAL');
  return result;
}
export function formatProtectionDecimal(value) {
  if (typeof value !== 'bigint' || value < 0n) throw new Error('INVALID_UNITS');
  const whole = value / PROTECTION_SCALE;
  const fraction = (value % PROTECTION_SCALE).toString().padStart(16, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
export function protectionRatio(numerator, denominator) {
  if (denominator <= 0n || numerator < 0n) throw new Error('INVALID_RATIO');
  return numerator * PROTECTION_SCALE / denominator;
}

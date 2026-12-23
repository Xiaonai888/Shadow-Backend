// Exact fixed-point decimal arithmetic for offline accounting. No floating-point inputs.
const SCALE = 10n ** 18n;
export function parseDecimal(value) {
  if (typeof value !== 'string' || !/^-?\d{1,30}(\.\d{1,18})?$/.test(value)) throw new TypeError('INVALID_DECIMAL');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const result = BigInt(whole) * SCALE + BigInt(fraction.padEnd(18, '0'));
  return negative ? -result : result;
}
export function formatDecimal(value) {
  if (typeof value !== 'bigint') throw new TypeError('INVALID_FIXED_POINT');
  const abs = value < 0n ? -value : value;
  const fraction = (abs % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${abs / SCALE}${fraction ? '.' + fraction : ''}`;
}
export function multiplyExact(a, b) {
  const product = a * b;
  if (product % SCALE !== 0n) throw new RangeError('PRECISION_LOSS');
  return product / SCALE;
}

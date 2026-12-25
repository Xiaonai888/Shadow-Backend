// Pure calculation for a proposed limit BUY, not a market-order price guarantee.
const S=10n**16n;
export function units(v){if(typeof v!=='string'||!/^(0|[1-9]\d{0,15})(\.\d{1,16})?$/.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(16,'0'));}
export function format(n){return `${n/S}.${String(n%S).padStart(16,'0')}`;}
export function limitBuyBound({quantity,limitPrice}){const q=units(quantity),p=units(limitPrice);if(q<=0n||p<=0n)throw Error('INVALID_BOUND');return format((q*p+S-1n)/S);}

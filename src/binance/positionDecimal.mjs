export const SCALE=10n**18n;
export function units(v){if(typeof v!=='string'||!/^\d{1,30}(\.\d{1,18})?$/.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*SCALE+BigInt(b.padEnd(18,'0'));}
export function decimal(n){const a=n<0n?-n:n;return `${n<0n?'-':''}${a/SCALE}.${String(a%SCALE).padStart(18,'0')}`;}

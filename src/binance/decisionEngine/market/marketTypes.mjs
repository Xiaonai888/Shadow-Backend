import {parseDecimal} from '../core/decimal.mjs';
export const INTERVALS=Object.freeze({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000});
export function symbolOf(s){if(typeof s!=='string'||!/^[A-Z0-9]{2,30}$/.test(s))throw new TypeError('INVALID_SYMBOL');return s;}
export function timestamp(v){if(!Number.isSafeInteger(v)||v<0)throw new TypeError('INVALID_TIMESTAMP');return v;}
export function amount(v,zero=false){const n=parseDecimal(v);if(n<0n||(!zero&&n===0n))throw new RangeError('INVALID_AMOUNT');return n;}
export function intervalMs(i){if(!Object.hasOwn(INTERVALS,i))throw new TypeError('INVALID_INTERVAL');return INTERVALS[i];}

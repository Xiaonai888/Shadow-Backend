import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
// Exact match: no market fallback, extra parameters, or price changes.
export function reviewLimitWire(draft,packet){try{const expected=buildLimitWireContract(draft);const keys=Object.keys(expected);const match=packet!==null&&typeof packet==='object'&&Object.keys(packet).length===keys.length&&keys.every(k=>Object.hasOwn(packet,k)&&packet[k]===expected[k]);return {status:match?'WIRE_MATCH_ONLY':'DENIED',executionAllowed:false};}catch{return {status:'DENIED',executionAllowed:false};}}

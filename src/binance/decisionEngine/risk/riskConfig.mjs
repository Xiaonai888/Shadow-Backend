import {parseDecimal} from '../core/decimal.mjs';
export const ONE=parseDecimal('1');
export function positive(v){const n=parseDecimal(v);if(n<=0n)throw Error('NON_POSITIVE');return n;}
export function nonnegative(v){const n=parseDecimal(v);if(n<0n)throw Error('NEGATIVE');return n;}
export function fraction(v){const n=positive(v);if(n>ONE)throw Error('INVALID_FRACTION');return n;}
// No defaults or authorization: caller supplies a hypothetical policy.
export function validateRiskConfig(c){if(c?.scope!=='spot_demo'||typeof c.version!=='string'||!c.version.trim()||!Number.isSafeInteger(c.maxPositions)||c.maxPositions<1||c.maxPositions>20)throw Error('INVALID_CONFIG');return {version:c.version,maxPositions:c.maxPositions,maxPositionFraction:fraction(c.maxPositionFraction),maxExposureFraction:fraction(c.maxExposureFraction),maxLossFraction:fraction(c.maxLossFraction),maxDailyLossFraction:fraction(c.maxDailyLossFraction),minRewardRisk:positive(c.minRewardRisk)};}

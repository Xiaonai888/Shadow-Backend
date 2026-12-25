import { parseDecimal } from './decisionEngine/core/decimal.mjs';
import { isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';

const ASSET=/^[A-Z0-9]{1,20}$/;

// Compare every signed exchange asset, including assets outside the bot's
// allowlist. Locked balances, extra nonzero assets and missing positions deny.
export function assertAttestationBalance(inventory,balance,nowMs){
  if(!Array.isArray(inventory)||inventory.length>10||
     balance?.researchOnly!==true||balance.executionAllowed!==false||
     !isResearchObservationFresh(balance.at,nowMs)||
     !Array.isArray(balance.balances)||balance.balances.length<1||balance.balances.length>11)
    throw Error('ATTESTATION_BALANCE_INVALID');
  const expected=new Map();
  for(const p of inventory){
    if(typeof p?.base!=='string'||!ASSET.test(p.base)||p.base==='USDT'||
       p.symbol!==p.base+'USDT'||expected.has(p.base))
      throw Error('ATTESTATION_POSITION_INVALID');
    const qty=parseDecimal(p.quantity);
    if(qty<=0n)throw Error('ATTESTATION_POSITION_INVALID');
    expected.set(p.base,qty);
  }
  const seen=new Set();
  for(const b of balance.balances){
    if(typeof b?.asset!=='string'||!ASSET.test(b.asset)||seen.has(b.asset))
      throw Error('ATTESTATION_BALANCE_INVALID');
    seen.add(b.asset);
    const free=parseDecimal(b.free),locked=parseDecimal(b.locked);
    if(free<0n||locked!==0n)throw Error('ATTESTATION_BALANCE_LOCKED_OR_INVALID');
    if(b.asset==='USDT')continue;
    if(!expected.has(b.asset)){
      if(free!==0n)throw Error('ATTESTATION_UNTRACKED_ASSET');
      continue;
    }
    if(free!==expected.get(b.asset))throw Error('ATTESTATION_QUANTITY_MISMATCH');
    expected.delete(b.asset);
  }
  if(!seen.has('USDT')||expected.size)throw Error('ATTESTATION_BALANCE_MISSING');
}

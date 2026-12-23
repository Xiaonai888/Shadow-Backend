import {units} from './positionDecimal.mjs';

/** Offline consistency check for a complete, single-market ledger snapshot.
 * Returns a problem instead of silently reconciling an incomplete history.
 */
export function comparePositionSnapshot(verifiedSnapshot,computedSnapshot){
  try{
    if(!verifiedSnapshot||!computedSnapshot||
      verifiedSnapshot.accountId!==computedSnapshot.accountId||
      verifiedSnapshot.symbol!==computedSnapshot.symbol) return {ok:false,reason:'SCOPE_MISMATCH'};
    if(units(verifiedSnapshot.quantity)!==units(computedSnapshot.quantity))
      return {ok:false,reason:'QUANTITY_MISMATCH'};
    if(units(verifiedSnapshot.cost)!==units(computedSnapshot.cost))
      return {ok:false,reason:'COST_MISMATCH'};
    return {ok:true,reason:null};
  }catch{return {ok:false,reason:'INVALID_SNAPSHOT'};}
}

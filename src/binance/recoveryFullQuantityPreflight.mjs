// Offline full-fill quantity check, independent of release authority.
const units=v=>{if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$/.test(v))throw Error('DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));};
export function reviewRecoveryFullQuantity(reservation,order){
 const out=status=>Object.freeze({status,executionAllowed:false,safeToRelease:false});
 if(order?.status!=='FILLED')return out('NOT_FULL_FILL');
 try{const reserved=units(reservation.quantity),executed=units(order.executedQty),original=units(order.origQty),quote=units(order.cummulativeQuoteQty);return out(reserved>0n&&reserved===executed&&reserved===original&&quote>0n?'FULL_QUANTITY_MATCH_ONLY':'QUANTITY_MISMATCH');}catch{return out('INVALID_QUANTITY_EVIDENCE');}
}

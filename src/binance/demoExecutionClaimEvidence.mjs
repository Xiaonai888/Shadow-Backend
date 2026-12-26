// Offline-only scrutiny of a durable database claim; never an execution permit.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ORDER=/^shd_[a-f0-9]{32}$/;
const states=new Set(['RESERVED','UNKNOWN']);
const reject=(reason)=>Object.freeze({accepted:false,reason,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
export function reviewExecutionClaimEvidence({draft,claim}={}) {
  if(!draft||!UUID.test(draft.accountId??'')||!ORDER.test(draft.id??'')||
    !/^[A-Z0-9]{5,20}$/.test(draft.symbol??'')||!['BUY','SELL'].includes(draft.side))return reject('INVALID_DRAFT');
  if(!claim||typeof claim!=='object'||Array.isArray(claim))return reject('MISSING_CLAIM');
  if(claim.account_id!==draft.accountId.toLowerCase()||claim.id!==draft.id||
    claim.symbol!==draft.symbol||claim.side!==draft.side)return reject('SCOPE_MISMATCH');
  if(!states.has(claim.state))return reject('INVALID_CLAIM_STATE');
  if(claim.executionAllowed!==false||claim.retryAllowed!==false||claim.releaseAllowed!==false)
    return reject('UNSAFE_CLAIM_FLAGS');
  return Object.freeze({accepted:true,reason:'UNRESOLVED_RECORD_HELD',executionAllowed:false,retryAllowed:false,releaseAllowed:false});
}

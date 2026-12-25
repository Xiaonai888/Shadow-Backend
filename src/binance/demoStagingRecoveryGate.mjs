// Read-only gate. Never retry a reservation or release it on an ambiguous result.
export function reviewStagingOutcome(value) {
 const status=value?.executionAllowed===false?value.status:null;
 return Object.freeze({status:status==='STAGING_REVIEWED_NOT_SUBMITTED'?'HELD_FOR_REVIEW':status==='DISABLED'?'DISABLED':'RECONCILIATION_REQUIRED',executionAllowed:false});
}

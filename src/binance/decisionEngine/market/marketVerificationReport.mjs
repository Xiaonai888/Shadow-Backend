import {classifyVerificationEvidence} from './marketVerificationEvidence.mjs';
// Offline results and external evidence remain separate. No IO or implicit retries.
export function buildMarketVerificationReport({offlinePassed=false,publicEvidence=null}={}) {
 const publicResult=publicEvidence===null?{status:'NOT_RUN',publicVerified:false}:classifyVerificationEvidence(publicEvidence);
 return Object.freeze({offlineStatus:offlinePassed===true?'PASSED':'NOT_VERIFIED',publicStatus:publicResult.status,readyForMarketVerification:offlinePassed===true&&publicResult.publicVerified===true,researchOnly:true,executionAllowed:false});
}

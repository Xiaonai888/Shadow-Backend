import {assertEvidenceCoverage} from './demoRiskEvidenceCoverage.mjs';
import {calculateEvidenceValuation} from './demoRiskEvidenceValuation.mjs';
export function diagnoseRiskEvidence(intent,batch,now=Date.now()){
 try {const quotes=assertEvidenceCoverage(intent,batch,now);return Object.freeze({status:'UNVERIFIED_VALUATION',accountId:intent.accountId,portfolioQuote:calculateEvidenceValuation(batch.positions,quotes),complete:false,executionAllowed:false});}catch{return Object.freeze({status:'EVIDENCE_REJECTED',complete:false,executionAllowed:false});}
}

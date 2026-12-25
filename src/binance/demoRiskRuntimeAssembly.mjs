import {createDemoRiskFinalReview} from './demoRiskFinalReview.mjs';
import {createDemoRiskPreSubmitGate} from './demoRiskPreSubmitGate.mjs';
import {createDemoRiskReservedEvidenceReader} from './demoRiskReservedEvidenceReader.mjs';
import {createDemoRiskRuntimeChecks} from './demoRiskRuntimeChecks.mjs';
export function createDemoRiskRuntimeAssembly({client,enabled=()=>false,policyFor,portfolioFor,marketFor,stateFor,clock=Date.now}) {
 const finalReview=createDemoRiskFinalReview({policyFor,portfolioFor,marketFor,stateFor,clock});
 const reservedEvidenceFor=createDemoRiskReservedEvidenceReader({client,clock});
 const preSubmitGate=createDemoRiskPreSubmitGate({enabled,policyFor,reservedEvidenceFor,stateFor,clock});
 return createDemoRiskRuntimeChecks({enabled,finalReview,preSubmitGate});
}

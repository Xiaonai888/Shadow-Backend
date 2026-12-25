import {createDemoResearchPolicyDraftWriter} from './demoResearchPolicyDraftWriter.mjs';
import {normalizeResearchPreviewPolicy} from './researchPreviewPolicy.mjs';
export function assembleDemoResearchPolicyDraftWriter({client,clock=Date.now}={}){
 return createDemoResearchPolicyDraftWriter({client,clock,normalize:normalizeResearchPreviewPolicy});
}

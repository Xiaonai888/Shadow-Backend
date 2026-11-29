import { normalizeShadowQaSourceSelection, prepareShadowQaAcademySource } from './shadowQaAcademySource.js'
import { createShadowQaIndex } from './shadowQaIndex.js'
import { createShadowQaSmartMatch } from './shadowQaSmartMatch.js'
import { reviewShadowQaSnapshot } from './shadowQaReview.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Academy review request',400)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Knowledge changed. Refresh and review again.',409)
export function createShadowQaAcademyReview({academyStore,qaAdmin}={}){
  if(typeof academyStore?.read!=='function'||typeof qaAdmin?.read!=='function')throw new TypeError('Academy source and Q&A reader required')
  return Object.freeze({async preview(input){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'selection')||!Number.isInteger(input.expected_version)||input.expected_version<1||input.expected_version>2147483647)throw invalid()
    const selection=normalizeShadowQaSourceSelection(input.selection)
    const current=await qaAdmin.read()
    if(current.version!==input.expected_version)throw conflict()
    const source=await academyStore.read(selection.source_id)
    const candidate=prepareShadowQaAcademySource(source,selection)
    const index=createShadowQaIndex(current)
    const match=index.inspect(candidate.entry)
    const suggestions=createShadowQaSmartMatch(current.entries).suggest({scope:candidate.entry.scope,language:candidate.entry.language,question:candidate.entry.question})
    let proposal=null
    if(match.action==='new'){
      const entries=[...current.entries,candidate.entry]
      proposal={expected_version:current.version,entries,review:reviewShadowQaSnapshot(current.entries,entries)}
    }
    return {version:current.version,...candidate,match,suggestions,proposal,published:false,external_requests:0}
  }})
}

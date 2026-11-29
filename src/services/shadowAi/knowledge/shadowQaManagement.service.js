import { createShadowQaAdmin } from './shadowQaAdmin.service.js'
import { createShadowQaCache } from './shadowQaCache.service.js'
import { createShadowQaPlayground } from './shadowQaPlayground.service.js'
import { createShadowQaRegressionGate } from './shadowQaRegressionGate.service.js'
import { createShadowQaAcademyReview } from './shadowQaAcademyReview.service.js'
import { createShadowQaWordImport } from './shadowQaWordImport.service.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const unavailable=()=>shadowAiError('SHADOW_AI_QA_UNAVAILABLE','Knowledge feature is not configured',503)
export function createShadowQaManagement({db,localAnswer,loadApprovedCases,academyStore,prepareDocument,now=Date.now}={}){
  if(typeof localAnswer!=='function'||typeof loadApprovedCases!=='function')throw new TypeError('Local answer and approved regression cases required')
  const cache=createShadowQaCache({readSnapshot:()=>admin.read(),now})
  const admin=createShadowQaAdmin({db,invalidate:()=>cache.invalidate()})
  const playground=createShadowQaPlayground({localAnswer,qaCache:cache})
  const gate=createShadowQaRegressionGate({qaAdmin:admin,playground,loadApprovedCases})
  const academy=academyStore?createShadowQaAcademyReview({academyStore,qaAdmin:admin}):null
  const word=prepareDocument?createShadowQaWordImport({prepareDocument,qaAdmin:admin}):null
  const management=Object.freeze({
    read:admin.read,history:admin.history,preview:admin.preview,publish:gate.publish,rollback:gate.rollback,
    test:playground.test,batch:playground.batch,
    academyPreview(input){if(!academy)throw unavailable();return academy.preview(input)},
    wordPreview(input){if(!word)throw unavailable();return word.preview(input)},
  })
  return Object.freeze({management,qaCache:cache})
}

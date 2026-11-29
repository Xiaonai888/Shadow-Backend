import { createShadowQaManagement } from './shadowQaManagement.service.js'
import { createShadowQaAdminHandlers } from './shadowQaAdminHandlers.js'
import { createShadowQaLocalAdapter } from './shadowQaLocalAdapter.js'
import { createShadowQaApprovedCasesLoader } from './shadowQaProtectedCases.js'

export function createShadowQaIntegration({db,understandReader,loadApprovedCases,academyStore,prepareDocument,now=Date.now}={}){
  const localAnswer=createShadowQaLocalAdapter({understandReader})
  const approvedCases=createShadowQaApprovedCasesLoader({loadApprovedCases})
  const service=createShadowQaManagement({db,localAnswer,loadApprovedCases:approvedCases,academyStore,prepareDocument,now})
  const handlers=createShadowQaAdminHandlers({management:service.management})
  return Object.freeze({...service,handlers})
}

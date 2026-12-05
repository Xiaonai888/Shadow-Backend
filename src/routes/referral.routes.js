import { createReferralSecurity, referralPrivateResponse, referralDisabled } from './referralSecurity.middleware.js'
import { registerReferralReaderRoutes } from './referralReader.routes.js'
import { registerReferralAdminRoutes } from './referralAdmin.routes.js'
import { createReferralReaderService } from '../services/referralReader.service.js'
import { createReferralAdminReportingService } from '../services/referralAdminReporting.service.js'
import { registerReferralAdminReportingRoutes } from '../services/referralAdminReportingRoutes.service.js'
import { createReferralPaymentIntegration } from '../services/referralPaymentIntegration.service.js'

// Composition root for the two referral routers. Only trusted server code may
// supply readiness and adapters. Do not pass req.body or client config here.
// The old withdrawal service is deliberately not accepted: all requests and
// admin actions must use the verified payment implementation from Batch 17.
const requireFunctions = (options, names) => {
  if (!options || names.some(name => typeof options[name] !== 'function')) {
    throw new TypeError('Referral integration adapters incomplete: ' + names.filter(name => typeof options?.[name] !== 'function').join(', '))
  }
}

export function createReferralRouters({ Router, ready = false, middleware, adapters, exportLimit } = {}) {
  if (typeof Router !== 'function') throw new TypeError('Existing Express Router factory required')
  const readerRouter = Router(), adminRouter = Router()
  readerRouter.use(referralPrivateResponse)
  adminRouter.use(referralPrivateResponse)
  if (ready !== true) {
    readerRouter.use(referralDisabled)
    adminRouter.use(referralDisabled)
    return { readerRouter, adminRouter }
  }

  // Fail closed at construction if any mandatory integration is absent.
  // withTransaction must run on one database transaction; a sequence of
  // separate Supabase REST calls does not meet this contract.
  requireFunctions(adapters, [
    'authenticate', 'authorizeAdmin', 'execute', 'withTransaction',
    'checkBindingEligibility', 'atomicTransfer', 'resolveUsername', 'queryExport',
    'loadCanonicalRate', 'checkWithdrawalRisk', 'verifyPrivateQr',
    'verifyOwnerPin', 'verifyBankPayment', 'claimPayment', 'verifyNoPayment', 'signPrivateQr',
  ])
  if (typeof exportLimit !== 'function') throw new TypeError('Referral export limiter required')
  const security = createReferralSecurity(middleware)
  const reader = createReferralReaderService({ ...adapters, ready: true })
  const reporting = createReferralAdminReportingService({ ...adapters, ready: true })
  const payment = createReferralPaymentIntegration({ ...adapters, ready: true })

  registerReferralReaderRoutes(readerRouter, { reader, withdrawal: payment.withdrawal, security })
  payment.registerReaderRoutes(readerRouter, middleware)
  registerReferralAdminRoutes(adminRouter, { withdrawal: payment.withdrawal, security, adminDetail: payment.adminDetail })
  registerReferralAdminReportingRoutes(adminRouter, { reporting, security, exportLimit })
  return { readerRouter, adminRouter }
}

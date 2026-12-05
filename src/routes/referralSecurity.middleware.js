// Reuse the existing authentication, origin/CSRF and distributed rate-limit
// infrastructure via injected middleware. No parallel in-memory limiter.
// readerAuth/adminAuth must validate sessions and populate canonical identity.
// adminRead/adminManage must enforce respective referral permissions server-side.
// Limiters must key on authenticated identity (and shared abuse controls), not body.
const keys=['readerAuth','adminAuth','adminRead','adminManage','readerReadLimit','readerWriteLimit','adminReadLimit','adminWriteLimit','writeGuard']
export function createReferralSecurity(middleware) {
  if (!middleware || keys.some(k=>typeof middleware[k]!=='function')) throw new TypeError('Referral security middleware is incomplete')
  const m=middleware
  return Object.freeze({
    readerRead:[m.readerAuth,m.readerReadLimit],
    readerWrite:[m.readerAuth,m.readerWriteLimit,m.writeGuard],
    adminRead:[m.adminAuth,m.adminReadLimit,m.adminRead],
    adminWrite:[m.adminAuth,m.adminWriteLimit,m.adminManage,m.writeGuard],
  })
}
export function referralPrivateResponse(req,res,next) {
  res.set('Cache-Control','private, no-store')
  next()
}
export function referralDisabled(req,res) {
  res.set('Cache-Control','private, no-store')
  return res.status(503).json({ok:false,code:'REFERRAL_NOT_READY'})
}

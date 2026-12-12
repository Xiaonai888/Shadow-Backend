// HTTP integration adapter; not mounted until the controller integration batch.
import { loadPurchasedPdfPage } from './authorStorePdfProtection.service.js'
export function createPurchasedPdfPageHandler(db, { loadPage = loadPurchasedPdfPage, logger = console } = {}) {
  return async function purchasedPdfPage(req, res) {
    res.set('Cache-Control','private, no-store')
    const buyerId = req.user?.user_id || req.user?.id
    if (!buyerId) return res.status(401).json({ok:false,code:'LOGIN_REQUIRED',message:'Sign in required'})
    try {
      const rawLimit = req.query?.limit
      const cursor = req.query?.cursor ?? null
      if ((rawLimit !== undefined && (typeof rawLimit !== 'string' || !/^\d{1,3}$/.test(rawLimit) || Number(rawLimit)<1)) || (cursor !== null && (typeof cursor !== 'string' || cursor.length>512))) {
        return res.status(400).json({ok:false,code:'INVALID_PDF_PAGE',message:'Invalid purchased PDF page'})
      }
      const page = await loadPage(db,{buyerId,limit:rawLimit===undefined?20:Number(rawLimit),cursor})
      return res.status(200).json(page)
    } catch(error) {
      if (error?.statusCode === 400 || error?.code === '22023') return res.status(400).json({ok:false,code:'INVALID_PDF_PAGE',message:'Invalid purchased PDF page'})
      logger.error('PURCHASED_PDF_PAGE_FAILED', {code:error?.code || 'UNKNOWN'})
      return res.status(500).json({ok:false,code:'PURCHASED_PDF_PAGE_FAILED',message:'Unable to load purchased PDFs'})
    }
  }
}

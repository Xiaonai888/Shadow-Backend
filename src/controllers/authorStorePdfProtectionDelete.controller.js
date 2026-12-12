// Future replacement for DELETE /me/products/:productId, via existing requireUser.
// Dependency injection keeps this new file inert until the route is explicitly wired.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId = value => typeof value === 'string' && UUID.test(value)
export function createProtectedAuthorStoreDeleteHandler(db, { logger = console } = {}) {
  return async function deleteProtectedAuthorStoreProduct(req, res) {
    res.set('Cache-Control', 'private, no-store')
    const userId = req.user?.user_id || req.user?.id
    const productId = req.params?.productId
    if (!userId) return res.status(401).json({ok:false,code:'LOGIN_REQUIRED',message:'Unauthorized'})
    if (!isId(userId) || !isId(productId)) return res.status(400).json({ok:false,code:'INVALID_PRODUCT_ID',message:'Invalid product identifier'})
    try {
      const {data:page,error:pageError} = await db.from('author_pages').select('id').eq('user_id',userId).eq('status','active').maybeSingle()
      if (pageError) throw pageError
      if (!page || !isId(page.id)) return res.status(403).json({ok:false,code:'AUTHOR_PAGE_REQUIRED',message:'Active Author Page required'})
      const {data,error} = await db.rpc('retire_author_store_private_pdf_v1', {p_product_id:productId,p_author_page_id:page.id,p_user_id:userId})
      if (error) throw error
      const result = Array.isArray(data) ? data[0] : data
      if (result?.ok === true) {
        const removed = Date.parse(result.pdf_removed_at), expiry = Date.parse(result.protection_expires_at)
        if (String(result.product_id).toLowerCase() !== productId.toLowerCase() || !Number.isFinite(removed) || expiry-removed !== 90*86400000) throw new Error('Invalid PDF retirement response')
        return res.status(200).json({ok:true,message:'PDF removed from sale',product_id:productId,pdf_removed_at:result.pdf_removed_at,protection_expires_at:result.protection_expires_at,already_removed:result.already_removed===true})
      }
      if (result?.ok !== false) throw new Error('Invalid PDF retirement response')
      if (result.code === 'PDF_NOT_FOUND') return res.status(404).json({ok:false,code:result.code,message:'Product not found'})
      if (result.code === 'PDF_PRIVATE_MIGRATION_REQUIRED') return res.status(409).json({ok:false,code:result.code,message:'This PDF must be migrated to private storage before removal. Existing reader access has not changed.'})
      if (result.code !== 'NOT_PDF') throw new Error('Unexpected PDF retirement result')
      // Existing physical-book behavior, constrained to books to fail closed on type races.
      const {data:book,error:bookError}=await db.from('author_store_products').delete().eq('id',productId).eq('author_page_id',page.id).eq('user_id',userId).eq('product_type','book').select('id').maybeSingle()
      if (bookError) throw bookError
      if (!book) return res.status(404).json({ok:false,code:'PRODUCT_NOT_FOUND',message:'Product not found'})
      return res.status(200).json({ok:true,message:'Product deleted',product_id:productId})
    } catch (error) {
      logger.error('AUTHOR_STORE_PROTECTED_DELETE_FAILED',{code:error?.code || 'UNKNOWN'})
      return res.status(500).json({ok:false,code:'PRODUCT_DELETE_FAILED',message:'Failed to delete product'})
    }
  }
}

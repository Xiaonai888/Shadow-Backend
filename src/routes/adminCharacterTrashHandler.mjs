export function handleAdminCharacterTrash(load) {
  return async (req,res) => {
    res.set('Cache-Control','private, no-store')
    res.set('X-Robots-Tag','noindex')
    try { return res.json(await load(req.query)) }
    catch (error) {
      const code = error?.code === 'ADMIN_CHARACTER_TRASH_BUSY' ? error.code : 'ADMIN_CHARACTER_TRASH_UNAVAILABLE'
      console.error('[admin-character-trash-route]', {stage:'READ_TRASH',code})
      return res.status(503).json({ok:false,code,message:'Character Trash monitoring is temporarily unavailable. Please retry.'})
    }
  }
}

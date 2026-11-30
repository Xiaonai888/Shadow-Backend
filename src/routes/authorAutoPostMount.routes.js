import authorRoutes from './authorAutoPost.routes.js'
import extendedRoutes from './authorAutoPostExtended.routes.js'
import managedTelegramRoutes from './authorAutoPostManagedTelegram.routes.js'
import adminRoutes from './adminAuthorAutoPost.routes.js'
import settingsRoutes from './adminAuthorAutoPostSettings.routes.js'
const mounted=new WeakSet()
export function mountAuthorAutoPostRoutes(app){
 if(typeof app?.use!=='function')throw new TypeError('AUTHOR_AUTO_POST_APP_REQUIRED')
 if(mounted.has(app))return false
 app.use('/api/author/auto-post/platforms/telegram/managed',managedTelegramRoutes)
 app.use('/api/author/auto-post/platforms',extendedRoutes)
 app.use('/api/author/auto-post',authorRoutes)
 app.use('/api/admin/author-auto-post/settings',settingsRoutes)
 app.use('/api/admin/author-auto-post',adminRoutes)
 mounted.add(app)
 return true
}

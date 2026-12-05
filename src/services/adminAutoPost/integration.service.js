import {supabase} from '../../config/supabase.js'
import {createPromotionDestinationRegistry} from '../telegramPromotion/destinationRegistry.service.js'
import {createPrimaryPromotionDestination} from '../telegramPromotion/primaryDestination.service.js'
import {createAdminAutoPostStore} from './store.service.js'
import {createAdminAutoPostDestinations} from './destinations.service.js'
import {createAdminAutoPostRequests} from './requests.service.js'
import {createAdminAutoPostHistory} from './history.service.js'
import {adminAutoPostMediaOrigin} from './bootstrap.service.js'
import {AutoPostError} from './validation.service.js'
import {createAdminAutoPostRouter} from '../../routes/adminAutoPost.routes.js'
// Reuses configured storage and existing connection registry. No new credentials or settings.
// No auto-start, route mount or worker activation at import time.
export function createAdminAutoPostIntegration({db=supabase,canPublish=()=>false,canQueue=()=>false,verifyMedia,wake,publicOrigin=process.env.R2_PUBLIC_URL}={}){
  const store=createAdminAutoPostStore(db)
  const destinations=createAdminAutoPostDestinations({db,registry:createPromotionDestinationRegistry({db}),primary:createPrimaryPromotionDestination({db}),canPublish:(platform,language)=>canQueue()===true&&canPublish(platform,language)===true})
  const requests=createAdminAutoPostRequests({store,destinations,verifyMedia,publicOrigin,canQueue,wake})
  const history=createAdminAutoPostHistory(db)
  const service=Object.freeze({...requests,
    history:query=>history.list(query),
    config:()=>{
      const mediaOrigin=adminAutoPostMediaOrigin(publicOrigin)
      if(!mediaOrigin)throw new AutoPostError('AAP_MEDIA_UNAVAILABLE',503)
      return {mediaOrigin}
    }
  })
  return Object.freeze({store,destinations,service,router:createAdminAutoPostRouter(service)})
}

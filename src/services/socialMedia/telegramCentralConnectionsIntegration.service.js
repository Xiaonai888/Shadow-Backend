import {createTelegramCentralConnections} from './telegramCentralConnections.service.js'
import {parseEventDestination,createEventDestinationVerifier} from '../telegramEvent/destinations.service.js'
import {promotionDestinationBotToken,createTelegramDestinationVerifier} from '../telegramPromotion/destinationRegistry.service.js'

export function createTelegramCentralConnectionsIntegration({db,env=process.env,fetchImpl=globalThis.fetch}={}){
  const verifyPromotion=createTelegramDestinationVerifier({fetchImpl})
  const verifyEvent=createEventDestinationVerifier({token:()=>env.TELEGRAM_EVENT_BOT_TOKEN||'',fetchImpl})
  return createTelegramCentralConnections({
    db,parseDestination:parseEventDestination,
    verifyPromotion:({language,chat})=>verifyPromotion({token:promotionDestinationBotToken(language,env),chat}),
    async verifyEvent({kind,chat}){
      const result=await verifyEvent({[kind]:chat})
      const item=result[kind]
      return item?{chatId:item.id,kind:item.type==='channel'?'channel':'group',title:item.name}:null
    }
  })
}

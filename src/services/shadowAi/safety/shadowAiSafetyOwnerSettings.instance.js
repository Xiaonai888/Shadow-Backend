import {verifyAdminPasskeyPin} from '../../adminPasskeyPin.service.js'
import {createShadowAiSafetyOwnerSettings} from './shadowAiSafetyOwnerSettings.service.js'
export function bindShadowAiSafetyOwnerSettings(monitor){
  return createShadowAiSafetyOwnerSettings({monitor,verifyPin:verifyAdminPasskeyPin})
}

import { randomInt } from 'node:crypto'
import { DAILY_SPIN_POLICY } from './dailySpin.config.js'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function createDailySpinAtomicService(supabase) {
  async function rpc(name,args) {
    const {data,error}=await supabase.rpc(name,args)
    if(error) throw error
    if(!data || typeof data !== 'object') throw new Error('INVALID_DAILY_SPIN_RESPONSE')
    return data
  }
  return Object.freeze({
    async status(userId) {
      if(!uuid.test(userId)) throw new Error('INVALID_USER_ID')
      return rpc('daily_spin_status_v1',{p_user_id:userId})
    },
    async claim(userId,requestId) {
      if(!DAILY_SPIN_POLICY.enabled) throw new Error('DAILY_SPIN_DISABLED')
      if(!uuid.test(userId)||!uuid.test(requestId)) throw new Error('INVALID_DAILY_SPIN_ID')
      return rpc('daily_spin_claim_v1',{p_user_id:userId,p_request_id:requestId,p_ticket:randomInt(10000)})
    }
  })
}

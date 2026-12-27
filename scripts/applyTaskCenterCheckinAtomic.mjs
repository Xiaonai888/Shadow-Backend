import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
export function patch(s) {
 const a=s.indexOf('async function claimCheckInReward(')
 const b=s.indexOf('\n}\n',a)+2
 if(a<0||b<2) throw Error('Missing helper')
 const old=s.slice(a,b)
 if(old.includes("'claim_task_center_checkin_v1'")) {
  if (['reader_checkins','user_wallets','reader_reward_history'].some(x => old.includes(`.from('${x}')`))) {
   throw Error('Check-in helper mixes atomic and legacy writes')
  }
  return s
 }
 if(!['reader_checkins','user_wallets','reader_reward_history'].every(x=>old.includes(`.from('${x}')`))) throw Error('Unexpected source; no patch applied')
 return s.slice(0,a)+`async function claimCheckInReward(userId, sourceKey = 'daily_bonus', isPremium = false) {
  if (sourceKey !== 'daily_bonus') throw new Error('Unsupported check-in source')
  await getOrCreateWallet(userId)
  const { data, error } = await supabase.rpc('claim_task_center_checkin_v1', { p_user_id: userId })
  if (error) throw error
  if (!data || typeof data.already_claimed !== 'boolean' || !data.wallet || !data.check_in || (!data.already_claimed && (!data.reward || !data.history_item))) throw new Error('Invalid check-in RPC response')
  return data
}`+s.slice(b)
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 const p=resolve('src/controllers/tasks.controller.js'); const s=readFileSync(p,'utf8'); const next=patch(s); if(next!==s) writeFileSync(p,next); console.log(next===s?'Already patched':'Patched check-in helper')
}

import {createDailySpinAtomicService} from './dailySpinAtomic.service.js';
import {createDailySpinStatusCache} from './dailySpinStatusCache.js';
import {DAILY_SPIN_POLICY,publicDailySpinPolicy} from './dailySpin.config.js';
export function createDailySpinRuntime(supabase){
 const atomic=createDailySpinAtomicService(supabase);
 const cache=createDailySpinStatusCache({load:id=>atomic.status(id)});
 const active=new Set();
 return {invalidate:id=>cache.invalidate(id), async status(id){return {...await cache.get(id),enabled:DAILY_SPIN_POLICY.enabled,policy:publicDailySpinPolicy()}},async claim(id,key){
 if(!DAILY_SPIN_POLICY.enabled) throw new Error('DAILY_SPIN_DISABLED');
 if(active.has(id)) throw new Error('DAILY_SPIN_BUSY');
 active.add(id); try{return await atomic.claim(id,key)}finally{cache.invalidate(id);active.delete(id)}
 }};
}

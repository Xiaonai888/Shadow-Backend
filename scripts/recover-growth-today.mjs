import {supabase} from '../src/config/supabase.js'
import {recoverGrowthToday} from '../src/growthAnalysis/growthManualRecovery.js'
try {
 const [flag,day]=process.argv.slice(2)
 if(flag!=='--confirm-day'||process.argv.length!==4) throw new Error('USE_CONFIRM_DAY')
 const result=await recoverGrowthToday({db:supabase,day})
 console.log(JSON.stringify(result,null,2))
 if(!['observed','partial'].includes(result.status)) process.exitCode=1
} catch(error){console.error('GROWTH_RECOVERY_FAILED',error.code??error.message);process.exitCode=1}

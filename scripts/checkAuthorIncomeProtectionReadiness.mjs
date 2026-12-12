// Render Shell: node scripts/checkAuthorIncomeProtectionReadiness.mjs
// Empty batch only. Never changes flags, author balances or commission records.
import { supabase } from '../src/config/supabase.js'
import { authorIncomeProtectionCutoff } from '../src/services/authorIncomeProtectionWriter.service.js'
const env=process.env
const flags={protection:env.SHADOW_AUTHOR_INCOME_PROTECTION_READY==='true',referral:env.SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY==='true',seller:env.SHADOW_SELLER_EPISODE_ACCOUNTING_READY==='true'}
const cutoff=new Date(Date.now()-60000).toISOString()
const results={...flags}
try {
  results.cutoff_configuration=authorIncomeProtectionCutoff({...env,SHADOW_AUTHOR_INCOME_PROTECTION_READY:'true',SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT:cutoff})===cutoff
} catch (error) {
  results.cutoff_configuration=false
  results.configuration_error=error.message
}
for (const [key,rpc] of [['legacy_rpc','shadow_insert_protected_author_earnings_v1'],['referral_rpc','shadow_insert_protected_referral_earnings_v1']]) {
  try {
    const {data,error}=await supabase.rpc(rpc,{p_rows:[],p_enabled_at:cutoff})
    results[key]=!error && Array.isArray(data) && data.length===0
    if(error) results[`${key}_error`]=error.code||error.message
  } catch(error) {results[key]=false;results[`${key}_error`]=error.message}
}
results.pre_activation_smoke_ok=!flags.protection && flags.referral && !flags.seller && results.cutoff_configuration && results.legacy_rpc && results.referral_rpc
console.log(JSON.stringify(results,null,2))
if(!results.pre_activation_smoke_ok)process.exitCode=1

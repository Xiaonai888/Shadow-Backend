import { pathToFileURL } from 'node:url'
import { createSeoJob, SEO_JOB_MODES } from '../src/services/seo/seoJob.service.js'
import { createSeoMaintenanceRuntime } from '../src/services/seo/seoMaintenanceRuntime.service.js'
import { getSeoPublisherRuntime } from '../src/services/seo/seoPublisherRuntime.service.js'

// Manual/trusted runner. No invocation from a web request. No automatic timer.
// Invoke from the repository root only after SQL, credentials, and staging checks.
// No secrets, raw DB errors or source rows printed to logs.
export async function runStorySeoJob(mode, env=process.env) {
  if(!SEO_JOB_MODES.includes(mode))throw Error('SEO_JOB_MODE')
  if(env.SHADOW_SEO_JOB_ENABLED!=='true'||env.SHADOW_SEO_MAINTENANCE_ENABLED!=='true')throw Error('SEO_JOB_DISABLED')
  if(mode.startsWith('publish-')&&env.SHADOW_STORY_SEO_PUBLISHER_ENABLED!=='true')throw Error('SEO_JOB_PUBLISHER_DISABLED')
  const {supabase}=await import('../src/config/supabase.js')
  const maintenance=createSeoMaintenanceRuntime({supabase,env})
  const activate=async()=>{
    const {data,error}=await supabase.rpc('shadow_seo_mark_ready_v1').abortSignal(AbortSignal.timeout(10000))
    if(error)throw Error('SEO_JOB_ACTIVATION_FAILED')
    return data
  }
  const job=createSeoJob({maintenance,activate,getPublisher:()=>getSeoPublisherRuntime(env)})
  return job.run(mode)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==3)throw Error('SEO_JOB_MODE')
    const result=await runStorySeoJob(process.argv[2])
    console.log(JSON.stringify(result))
    if(!['started','in_progress','done','ready','already_ready','published','unchanged'].includes(result?.status))process.exitCode=2
  }catch(error){
    const code=error?.code||error?.message
    console.error(typeof code==='string'&&/^SEO_[A-Z_]+$/.test(code)?code:'SEO_JOB_FAILED')
    process.exitCode=1
  }
}

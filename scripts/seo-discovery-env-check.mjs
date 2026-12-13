import { pathToFileURL } from 'node:url'
const nonempty = v => typeof v === 'string' && !!v.trim()
const flag = (e,k) => e[k]==='true'?'ON':e[k]==='false'||!nonempty(e[k])?'OFF':'INVALID'
const validBucket = v => typeof v==='string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(v)
const site='https://www.shadowerabook.site'
// Configuration only: never print secret values, make requests, or start jobs.
export function inspectSeoEnv(e={}) {
 const result=[]
 const add=(name,ok)=>result.push({name,result:ok?'PASS':'MISSING_OR_INVALID'})
 for(const name of ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','STORY_SEO_R2_ACCESS_KEY_ID','STORY_SEO_R2_SECRET_ACCESS_KEY','CHARACTER_SEO_R2_ACCESS_KEY_ID','CHARACTER_SEO_R2_SECRET_ACCESS_KEY']) add(name,nonempty(e[name]))
 add('R2_ACCOUNT_ID',/^[a-f0-9]{32}$/i.test(e.R2_ACCOUNT_ID||''))
 add('SEO_SITE_ORIGIN',e.SEO_SITE_ORIGIN===site||e.SEO_SITE_ORIGIN===site+'/')
 const names=['R2_BUCKET_NAME','STORY_SEO_R2_BUCKET_NAME','CHARACTER_SEO_R2_BUCKET_NAME','CHARACTER_MEDIA_R2_BUCKET_NAME']
 for(const name of names)add(name,validBucket(e[name]))
 add('four distinct bucket names',names.every(n=>validBucket(e[n]))&&new Set(names.map(n=>e[n])).size===4)
 let media=false
 try {const u=new URL(e.R2_PUBLIC_URL);media=u.protocol==='https:'&&u.pathname==='/'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.hostname.includes('.')&&!u.hostname.endsWith('.r2.dev')&&!u.hostname.endsWith('.r2.cloudflarestorage.com')}catch{}
 add('R2_PUBLIC_URL (public custom origin)',media)
 for(const name of ['SHADOW_SEO_JOB_ENABLED','SHADOW_SEO_MAINTENANCE_ENABLED','SHADOW_STORY_SEO_PUBLISHER_ENABLED','SHADOW_SEO_SCHEDULER_ENABLED','AUTHOR_CHARACTER_SEO_PUBLISHER_ENABLED'])result.push({name,result:flag(e,name)})
 return result
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // Render supplies process.env; no .env read needed and no secrets echoed.
 const result=inspectSeoEnv(process.env);console.table(result)
 if(result.some(r=>['MISSING_OR_INVALID','INVALID'].includes(r.result)))process.exitCode=2
}

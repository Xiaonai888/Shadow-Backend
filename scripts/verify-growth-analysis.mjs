#!/usr/bin/env node
// Offline-only release gate. No DB, API, credentials, migrations, or deployment.
import {readFileSync, readdirSync, existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'

function fail(code){console.error(`[GROWTH_GATE_FAILED] ${code}`);process.exitCode=1}
const cwd=process.cwd()
const root=resolve(cwd)
const required=[
 'src/growthAnalysis/growthDailyJob.service.js',
 'src/growthAnalysis/growthIntegration.service.js',
 'src/growthAnalysis/growthRuntimeHealth.js',
 'src/growthAnalysis/growthHealthSummary.js',
 'src/routes/adminGrowthAnalysis.routes.js',
 'src/routes/publicStories.routes.js',
 'sql/growth_analysis_job_checkpoint_v1.sql',
 'sql/growth_analysis_ai_reports_v1.sql',
 'sql/growth_analysis_verified_learning_v1.sql',
 'sql/growth_analysis_runtime_health_v1.sql',
]
let valid=true
for(const file of required){if(!existsSync(resolve(root,file))){console.error('[GROWTH_GATE_MISSING]',file);valid=false}}
if(!valid){fail('MISSING_FILE');process.exit()}
const route=readFileSync(resolve(root,'src/routes/publicStories.routes.js'),'utf8')
if(!/router\.get\(\s*['"]\/stories\/:storyId['"]\s*,\s*compressEpisodeJsonResponse\s*,\s*cachePublicStoryDataResponse\(['"]detail['"]\)\s*,\s*getPublicStoryById\s*\)/m.test(route)){
  fail('PROTECTED_STORY_ROUTE_CHANGED');process.exit()
}
const integration=readFileSync(resolve(root,'src/growthAnalysis/growthIntegration.service.js'),'utf8')
for(const flag of ['SHADOW_GROWTH_API_ENABLED','SHADOW_GROWTH_DAILY_JOB_ENABLED']){
 if(!integration.includes(flag)){fail('FEATURE_FLAG_MISSING');process.exit()}
}
const daily=readFileSync(resolve(root,'src/growthAnalysis/growthDailyJob.service.js'),'utf8')
if(!daily.includes('createGrowthJobCheckpoint')||!daily.includes('checkpoint.claim')||!daily.includes('checkpoint.finish')){
 fail('CHECKPOINT_NOT_WIRED');process.exit()
}
const files=readdirSync(resolve(root,'src/growthAnalysis'))
 .filter(file=>file.endsWith('.test.mjs'))
 .sort()
 .map(file=>`src/growthAnalysis/${file}`)
if(files.length<10){fail('INSUFFICIENT_TEST_DISCOVERY');process.exit()}
console.log(`[GROWTH_GATE] ${files.length} test files, offline execution`)
const result=spawnSync(process.execPath,['--test',...files],{
 cwd:root,stdio:'inherit',env:{...process.env,SHADOW_GROWTH_AI_ENABLED:'false'},
 timeout:120000,maxBuffer:1024*1024,
})
if(result.error || result.status!==0){fail(result.error?.code==='ETIMEDOUT'?'TEST_TIMEOUT':'TEST_FAILURE')}
else console.log('[GROWTH_GATE_PASSED] Offline tests; production remains unverified')

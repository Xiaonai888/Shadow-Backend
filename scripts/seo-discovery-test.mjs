import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
// Explicit offline regression suite. Never run the production SEO job.
const files=['tests/seoCatalogSource.test.mjs','tests/seoPublisher.test.mjs','tests/seoMaintenance.test.mjs','tests/seoJob.test.mjs','tests/seoScheduler.test.mjs','tests/seoMutationWake.test.mjs','tests/storySeoEdge.test.mjs','tests/storySeoDiscoveryPreview.test.mjs','tests/storySeoPublicCover.test.mjs','tests/characterStaticSeo.test.mjs','tests/authorCharacterSeoPublisher.test.mjs','tests/characterSeoDiscoveryPreview.test.mjs','tests/characterSeoPublicProfile.test.mjs','tests/authorCharacterSeoConsent.test.mjs','tests/seoDiscoveryReleaseCheck.test.mjs']
const missing=files.filter(f=>!existsSync(f));if(missing.length){console.error('Missing test files:',missing.join(', '));process.exitCode=2}else{
 const result=spawnSync(process.execPath,['--test','--test-concurrency=1',...files],{stdio:'inherit',timeout:120000});process.exitCode=result.status??2
}

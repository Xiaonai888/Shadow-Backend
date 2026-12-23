import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
test('observational execution only accepts positive evidence',()=>assert.match(read('src/services/storyDistributionVerifiedExecution.service.js'),/assessAudience\(s,baselines\[s\?\.audience\]\)==='good'/))
test('baseline excludes target actors and counts each actor once',()=>{const sql=read('sql/20261223_distribution_independent_baseline.sql');assert.match(sql,/not exists\(select 1/);assert.match(sql,/distinct on\(actor_key\)/)})
test('sample and baseline minimums remain bounded',()=>{assert.match(read('sql/20261223_distribution_cohort_baseline.sql'),/>=30/);assert.match(read('sql/20261223_distribution_independent_baseline.sql'),/>=300/);assert.match(read('sql/20261223_distribution_independent_baseline.sql'),/limit 100/)})

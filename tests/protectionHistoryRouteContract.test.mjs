import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
test('history endpoint is protected and registered once',()=>{
 const s=read('src/routes/adminSearchInsights.routes.js')
 assert.equal((s.match(/router\.get\('\/protection-report\/history'/g)||[]).length,1)
 assert.match(s,/router\.get\('\/protection-report\/history', requireAdminPermission\('system_control.view'\), adminSearchReadLimit, getAdminProtectionHistory\)/)
})
test('scheduler invokes history exactly once before empty-window return',()=>{
 const s=read('src/services/systemUsagePersistence.service.js')
 assert.equal((s.match(/void tickProtectionHistory\(now\)/g)||[]).length,1)
 assert.match(s,/const windowEnd = alignedWindowEnd\(now\)\s+void tickProtectionHistory\(now\)\s+const initial =/)
})

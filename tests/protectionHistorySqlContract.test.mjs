import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const sql=readFileSync(new URL('../SQL/20261226_protection_report_history_v1.sql',import.meta.url),'utf8')
test('migration declares bounded service-role-only retention contract',()=>{
 for(const pattern of [/primary key \(window_start, writer_id\)/i,/enable row level security/i,/revoke all on table .* from public, anon, authenticated, service_role/i,/grant select, insert, delete on table .* to service_role/i,/security invoker/i,/interval '30 days'/i,/limit 500/i,/grant execute on function .* to service_role/i])assert.match(sql,pattern)
})

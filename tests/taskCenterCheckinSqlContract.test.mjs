import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const s=readFileSync(new URL('../src/sql/task_center_checkin_atomic_v1.sql',import.meta.url),'utf8')
test('wallet lock precedes duplicate check and writes',()=>{assert.ok(s.indexOf('FOR UPDATE')<s.indexOf('IF c.last_claim_date'));assert.ok(s.indexOf('IF c.last_claim_date')<s.indexOf('INSERT INTO public.reader_checkins'))})
test('increment balances and restrict RPC',()=>{assert.match(s,/gem_balance=coalesce\(gem_balance,0\)\+coins/);assert.match(s,/FROM PUBLIC, anon, authenticated/);assert.match(s,/TO service_role/);assert.match(s,/COMMIT;/)})

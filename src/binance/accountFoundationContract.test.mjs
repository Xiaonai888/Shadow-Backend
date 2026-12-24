import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../../sql/120_account_foundation_guard.sql',import.meta.url),'utf8');
test('shared lock precedes bounded count and insert',()=>{assert.ok(sql.indexOf('pg_advisory_xact_lock(690063)')<sql.indexOf('LIMIT 10'));assert.ok(sql.indexOf('LIMIT 10')<sql.indexOf('INSERT INTO'));});
test('service role only RPC',()=>{assert.match(sql,/FROM PUBLIC,anon,authenticated/);assert.match(sql,/TO service_role/);assert.match(sql,/SECURITY INVOKER/);});

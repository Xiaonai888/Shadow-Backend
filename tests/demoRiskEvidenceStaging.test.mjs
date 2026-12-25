import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql = name => readFileSync(new URL('../sql/'+name,import.meta.url),'utf8');
test('staging portfolio cannot authorize trading',()=>{
 assert.match(sql('129_demo_portfolio_evidence.sql'), /'complete',false AND/);
});
test('reserved evidence cannot authorize submission',()=>{
 assert.match(sql('130_demo_reserved_risk_evidence.sql'), /'complete',false,'enabled',false/);
});
test('quote evidence has no service writer',()=>{
 const s=sql('128_demo_risk_quote_evidence.sql');
 assert.match(s,/GRANT SELECT ON/);
 assert.doesNotMatch(s,/GRANT[^;]*(INSERT|UPDATE)/i);
});

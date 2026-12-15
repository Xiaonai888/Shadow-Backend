import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packStoredResourceCostAttribution as pack, unpackStoredResourceCostAttribution as unpack } from '../src/services/resourceCostAttributionStorage.service.js'
const rows = Array.from({length:100}, (_, i) => ({ feature:'public_stories',kind:'external_request',direction:'outbound',dependency:'SUPABASE',route:`GET /api/public/stories/${i}`,target:'GET /rest/v1/stories',entry_point:'public_api',classification:'exact_route',count:i+1,bytes:(i+1)*1000,errors:i%3 }))
const source = {version:1,rows,totals:rows.reduce((a,r)=>({count:a.count+r.count,bytes:a.bytes+r.bytes,errors:a.errors+r.errors}),{count:0,bytes:0,errors:0}),coverage:{complete_route_detail:true,measured_groups:100}}
test('exact round trip, including counters and coverage',()=>{assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(source)))),source)})
test('real reduction on representative rows',()=>{const a=Buffer.byteLength(JSON.stringify(source)),b=Buffer.byteLength(JSON.stringify(pack(source)));assert.ok(b<a);console.log(`Representative JSON: ${a} -> ${b} bytes (${((1-b/a)*100).toFixed(1)}% reduction)`)})
test('old data unchanged',()=>assert.equal(unpack(source),source))
test('future additional fields are not dropped',()=>{const x={...source,rows:rows.map(r=>({...r,extra:42}))};assert.equal(pack(x),x)})
test('small data unchanged',()=>{const x={...source,rows:rows.slice(0,2)};assert.equal(pack(x),x)})
test('missing and unknown data remain unchanged',()=>{for(const x of [null,undefined,{version:2,rows:[]}]){assert.equal(pack(x),x);assert.equal(unpack(x),x)}})
test('malformed packed data fails explicitly',()=>{assert.throws(()=>unpack({version:1,rows:{format:'attribution-columns-v1',values:[['bad']]}}),/Invalid stored/);const x=pack(source);x.rows.values[0][8]=-1;assert.throws(()=>unpack(x),/Invalid stored/)})
test('pack and unpack do not mutate original',()=>{const before=JSON.stringify(source);unpack(pack(source));assert.equal(JSON.stringify(source),before)})

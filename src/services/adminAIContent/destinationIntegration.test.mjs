import test from 'node:test';
import assert from 'node:assert/strict';
import {createContentRuntime} from './runtime.js';
import {readFileSync} from 'node:fs';
test('disabled destination API and reservation perform no database calls',async()=>{const db={from(){throw Error('unexpected read')},rpc(){throw Error('unexpected rpc')}};const r=createContentRuntime({db,env:{}});for(const method of ['listDestinations','getDestination','saveDestination'])await assert.rejects(r.service[method]('km','LOVE_QUOTE'),{code:'AIC_DISABLED'});assert.equal((await r.reservationTick()).skipped,true)});
test('destination endpoints use shared read and write limits',()=>{const s=readFileSync(new URL('../../routes/adminAIContent.routes.js',import.meta.url),'utf8');assert.match(s,/router.get\('\/destinations\/:language\/:categoryId',reads,handle/);assert.match(s,/router.put\('\/destination\/:language\/:categoryId',writes,handle/);assert.ok(s.indexOf('requireAdminSession,(req')<s.indexOf("router.get('/destinations"))});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPromotionDiagnosticsRoutes} from './promotionDiagnosticsRoutes.service.js';
test('new routes do not overlap connection diagnostics and use separate rate limits',()=>{
 const calls=[];const router={get:(...a)=>calls.push(['GET',...a]),put:(...a)=>calls.push(['PUT',...a])};
 const auth=()=>{},reads=()=>{},writes=()=>{};
 mountPromotionDiagnosticsRoutes(router,{requireAdmin:auth,reads,writes,service:{}});
 assert.deepEqual(calls.map(x=>x.slice(0,2)),[['GET','/update-today-diagnostics'],['PUT','/update-today-diagnostics/settings'],['GET','/update-today-diagnostics/export']]);
 for(const c of calls){assert.equal(c[2],auth);assert.equal(c[3],c[0]==='PUT'?writes:reads)}
});
test('missing authentication fails closed',()=>assert.throws(()=>mountPromotionDiagnosticsRoutes({},{})));

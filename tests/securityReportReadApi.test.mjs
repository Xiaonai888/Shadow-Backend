import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminSecurityReportsController} from '../src/controllers/adminSecurityReports.controller.js'
const id='a'.repeat(64)
function fixture(started=true){
 const calls=[]
 const runtime={snapshot:()=>({started,nextScheduledAt:'2026-12-09T00:00:00.000Z'}),queries:{summary:async v=>{calls.push(v);return {ok:true}},list:async v=>{calls.push(v);return {ok:true,reports:[]}},details:async (...v)=>{calls.push(v);return v[0]===id?{ok:true,report:{id}}:null}},resolution:{}}
 const req=(extra={})=>({admin:{admin_id:'verified-admin',role:'admin'},query:{},params:{reportId:id},...extra})
 const res=()=>({statusCode:200,headers:{},status(n){this.statusCode=n;return this},set(k,v){this.headers[k]=v;return this},json(v){this.body=v;return this}})
 return {calls,runtime,req,res,c:createAdminSecurityReportsController(runtime)}
}
test('summary reports schedule only when runtime started',async()=>{for(const started of [true,false]){const f=fixture(started),r=f.res();await f.c.summary(f.req(),r);assert.equal(r.statusCode,200);assert.equal(f.calls[0].nextScheduledAt,started?'2026-12-09T00:00:00.000Z':null)}})
test('list uses bounded normalized filters and rejects invalid inputs before query',async()=>{const f=fixture();await f.c.list(f.req({query:{days:'7',page:'2',limit:'20',status:'warning'}}),f.res());assert.deepEqual(f.calls[0],{status:'warning',days:7,page:2,limit:20});for(const query of [{limit:'100'},{page:'0'},{status:'private'},{days:'999'},{page:['1','2']}]){const r=f.res();await f.c.list(f.req({query}),r);assert.equal(r.statusCode,400)}assert.equal(f.calls.length,1)})
test('detail validates report ID and paginates findings',async()=>{const f=fixture();let r=f.res();await f.c.details(f.req({query:{page:'3',limit:'20'}}),r);assert.equal(r.body.report.id,id);assert.equal(f.calls[0][1].page,3);r=f.res();await f.c.details(f.req({params:{reportId:'bad'}}),r);assert.equal(r.statusCode,400);r=f.res();await f.c.details(f.req({params:{reportId:'b'.repeat(64)}}),r);assert.equal(r.statusCode,404)})
test('missing verified actor cannot query; backend errors are sanitized',async()=>{const f=fixture();let r=f.res();await f.c.summary(f.req({admin:undefined}),r);assert.equal(r.statusCode,400);assert.equal(f.calls.length,0);f.runtime.queries.summary=async()=>{throw Error('private database detail')};r=f.res();await f.c.summary(f.req(),r);assert.equal(r.statusCode,503);assert.equal(r.headers['Retry-After'],'30');assert.doesNotMatch(JSON.stringify(r.body),/private database detail/)})

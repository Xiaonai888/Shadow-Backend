import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminAutoPostBootstrap,validAdminAutoPostReadiness,READINESS_CHECKS,adminAutoPostMediaOrigin} from '../src/services/adminAutoPost/bootstrap.service.js'
const rows=()=>READINESS_CHECKS.map(name=>({name,passed:true}))
function fixture({enabled=true,cleanup=false,result={data:rows()},config={},createRuntime,createCleanup}={}){
 const env={ADMIN_AUTO_POST_ENABLED:String(enabled),ADMIN_AUTO_POST_CLEANUP_ENABLED:String(cleanup),MEDIA_DIRECT_UPLOAD_ENABLED:'true',R2_PUBLIC_URL:'https://media.example.org',R2_ACCOUNT_ID:'a'.repeat(32),R2_BUCKET_NAME:'test',R2_ACCESS_KEY_ID:'mock',R2_SECRET_ACCESS_KEY:'mock',JWT_SECRET:'mock',...config}
 const calls={rpc:0,start:0,stop:0,route:0,cleanup:0,tick:0,errors:[],timers:[]}
 const runtime={router(){calls.route++},start(){calls.start++;return true},stop(){calls.stop++}}
 const db={rpc(name){assert.equal(name,'shadow_aap_readiness_v1');calls.rpc++;return Promise.resolve(result)}}
 const timers={set(fn,delay){const t={fn,delay,cleared:false};calls.timers.push(t);return t},clear(t){t.cleared=true}}
 const boot=createAdminAutoPostBootstrap({db,env,timers,onError:e=>calls.errors.push(e),createRuntime:createRuntime||(()=>runtime),createCleanup:createCleanup||(({enabled})=>{calls.cleanup++;return {async tick(){assert.equal(enabled(),true);calls.tick++;return {hasMore:true,failed:0}}}})})
 const res={set(){return this},status(code){this.code=code;return this},json(body){this.body=body;return this}}
 return {env,calls,boot,res,runtime}
}
test('readiness accepts all exact checks only',()=>assert.equal(validAdminAutoPostReadiness(rows()),true))
test('readiness rejects missing checks',()=>assert.equal(validAdminAutoPostReadiness(rows().slice(1)),false))
test('readiness rejects duplicate checks',()=>assert.equal(validAdminAutoPostReadiness([...rows().slice(1),rows()[1]]),false))
test('readiness rejects failed checks',()=>assert.equal(validAdminAutoPostReadiness(rows().map((r,i)=>i? r:{...r,passed:false})),false))
test('readiness rejects string true',()=>assert.equal(validAdminAutoPostReadiness(rows().map(r=>({...r,passed:'true'}))),false))
test('media origin rejects non HTTPS and credentials and paths',()=>{for(const u of ['http://media.example.org','https://user@media.example.org','https://media.example.org/path','https://media.example.org/?x=1','https://media.example.org:123'])assert.equal(adminAutoPostMediaOrigin(u),null);assert.equal(adminAutoPostMediaOrigin('https://media.example.org/'),'https://media.example.org')})
test('disabled by default, no query or worker',async()=>{const {boot,calls}=fixture({enabled:false});assert.equal(await boot.start(),false);assert.equal(calls.rpc,0);assert.equal(calls.start,0)})
test('bad config fails before DB',async()=>{const {boot,calls}=fixture({config:{MEDIA_DIRECT_UPLOAD_ENABLED:'false'}});assert.equal(await boot.start(),false);assert.equal(calls.rpc,0);assert.deepEqual(calls.errors,['AAP_CONFIG_NOT_READY'])})
test('database errors fail closed',async()=>{const {boot,calls}=fixture({result:{error:{message:'secret'}}});assert.equal(await boot.start(),false);assert.equal(calls.start,0);assert.deepEqual(calls.errors,['AAP_DATABASE_NOT_READY'])})
test('failed readiness cannot start',async()=>{const {boot,calls}=fixture({result:{data:[]}});assert.equal(await boot.start(),false);assert.equal(calls.start,0)})
test('route blocked before readiness',()=>{const {boot,res,calls}=fixture();boot.router({},res,()=>{});assert.equal(res.code,503);assert.equal(res.body.code,'AAP_NOT_READY');assert.equal(calls.route,0)})
test('concurrent starts share one readiness check',async()=>{const {boot,calls}=fixture();assert.deepEqual(await Promise.all([boot.start(),boot.start()]),[true,true]);assert.equal(calls.rpc,1);assert.equal(calls.start,1);assert.equal(await boot.start(),true);assert.equal(calls.rpc,1)})
test('ready forwards existing router and stop blocks requests',async()=>{const {boot,res,calls}=fixture();await boot.start();boot.router({},res,()=>{});assert.equal(calls.route,1);boot.stop();boot.router({},res,()=>{});assert.equal(res.code,503);assert.equal(calls.stop,1)})
test('cleanup disabled does not instantiate or schedule',async()=>{const {boot,calls}=fixture();await boot.start();assert.equal(calls.cleanup,0);assert.equal(calls.timers.length,0)})
test('cleanup enabled delays initial scan then processes bounded page',async()=>{const {boot,calls}=fixture({cleanup:true});await boot.start();assert.equal(calls.tick,0);assert.equal(calls.timers[0].delay,3600000);await calls.timers[0].fn();assert.equal(calls.tick,1);assert.equal(calls.timers[1].delay,60000);boot.stop();assert.equal(calls.timers[1].cleared,true)})
test('stop while preflight pending cannot start worker',async()=>{const {boot,calls}=fixture();const p=boot.start();boot.stop();assert.equal(await p,false);assert.equal(calls.start,0)})
test('runtime factory failure is sanitized',async()=>{const {boot,calls}=fixture({createRuntime(){throw Error('private secret')}});assert.equal(await boot.start(),false);assert.deepEqual(calls.errors,['AAP_BOOTSTRAP_FAILED'])})
test('cleanup factory failure prevents worker activation',async()=>{const {boot,calls}=fixture({cleanup:true,createCleanup(){throw Error('private')}});assert.equal(await boot.start(),false);assert.equal(calls.start,0);assert.equal(calls.stop,1)})
test('flag turned off blocks router',async()=>{const {boot,env,res}=fixture();await boot.start();env.ADMIN_AUTO_POST_ENABLED='false';boot.router({},res,()=>{});assert.equal(res.code,503)})

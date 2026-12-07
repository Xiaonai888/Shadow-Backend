import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createTelegramCentralConnectionsIntegration} from '../src/services/socialMedia/telegramCentralConnectionsIntegration.service.js'
const env={TELEGRAM_PROMOTION_BOT_TOKEN_KM:'1:promotion-km',TELEGRAM_PROMOTION_BOT_TOKEN:'3:promotion-default',TELEGRAM_EVENT_BOT_TOKEN:'2:event'}
function setup({eventAllowed=true,promotionAllowed=true,kind='channel'}={}){
  const calls=[],rpc=[]
  const fetchImpl=async(url,options)=>{
    const [,token,method]=url.match(/\/bot([^/]+)\/([^/]+)$/)
    const body=JSON.parse(options.body);calls.push({token,method,body})
    const botId=Number(token.split(':')[0])
    const allowed=botId===2?eventAllowed:promotionAllowed
    const info=method==='getMe'?{id:botId,is_bot:true}:method==='getChat'?{id:-1001234567890,title:'Test chat',type:kind}: {user:{id:botId},status:allowed?'administrator':'left',can_post_messages:allowed}
    return {ok:true,status:200,json:async()=>({ok:true,result:info})}
  }
  const db={async rpc(name,args){rpc.push({name,args});if(name==='telegram_connections_list_v1')return {data:{items:[]}};return {data:{items:args.p_rows.map(row=>({language:args.p_language,chat_id:row.chat_id,kind:row.kind,title:row.title,registered:true,promotion_assigned:false,promotion_enabled:false,event_assigned:false,event_enabled:false,promotion_verified_at:row.promotion_verified?'2026-12-07T00:00:00Z':null,event_verified_at:row.event_verified?'2026-12-07T00:00:00Z':null}))}}}}
  return {api:createTelegramCentralConnectionsIntegration({db,env,fetchImpl}),calls,rpc}
}
test('list uses only the central read RPC and does not contact Telegram',async()=>{const {api,calls,rpc}=setup();assert.deepEqual(await api.list(),{items:[]});assert.equal(calls.length,0);assert.equal(rpc[0].name,'telegram_connections_list_v1')})
test('public link resolves with both configured bots, using language-specific promotion token',async()=>{const {api,calls,rpc}=setup();const result=await api.register('km',{channel:'https://t.me/shadowtest',group:''});assert.equal(result.items[0].registered,true);assert.ok(result.items[0].promotion_verified_at);assert.ok(result.items[0].event_verified_at);assert.ok(calls.some(c=>c.token===env.TELEGRAM_PROMOTION_BOT_TOKEN_KM));assert.ok(calls.some(c=>c.token===env.TELEGRAM_EVENT_BOT_TOKEN));assert.ok(calls.every(c=>c.method!=='sendMessage'));assert.equal(rpc.length,1);assert.equal(rpc[0].name,'telegram_connections_register_v1');assert.equal(result.items[0].promotion_enabled,false);assert.equal(result.items[0].event_enabled,false)})
test('one bot can verify a connection without assigning either publisher',async()=>{const {api,rpc}=setup({eventAllowed:false});const result=await api.register('en',{channel:'@shadowtest'});assert.ok(result.items[0].promotion_verified_at);assert.equal(result.items[0].event_verified_at,null);assert.equal(rpc[0].args.p_rows[0].event_verified,false)})
test('both bots denied means no save',async()=>{const {api,rpc}=setup({promotionAllowed:false,eventAllowed:false});await assert.rejects(api.register('km',{channel:'@shadowtest'}),/VERIFY_FAILED/);assert.equal(rpc.length,0)})
test('group verification uses the group field',async()=>{const {api,rpc}=setup({kind:'supergroup'});const result=await api.register('km',{group:'@shadowtest'});assert.equal(result.items[0].kind,'group');assert.equal(rpc[0].args.p_rows[0].kind,'group')})
test('routes retain authorization and legacy APIs, central list precedes dynamic event route',()=>{const code=readFileSync(new URL('../src/routes/adminTelegramEvents.routes.js',import.meta.url),'utf8');assert.ok(code.indexOf('router.use(requireAdminSession)')<code.indexOf("router.get('/connections'"));assert.ok(code.indexOf('has_all_permissions')<code.indexOf("router.post('/connections/:language'"));assert.ok(code.indexOf("router.get('/connections'")<code.indexOf("router.get('/:id'"));assert.match(code,/router\.patch\('\/destinations\/:language'/);assert.match(code,/router\.post\('\/connections\/:language',writes/);assert.match(code,/error instanceof TelegramCentralConnectionError/)})

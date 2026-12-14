import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read = path => readFileSync(new URL(`../${path}`,import.meta.url),'utf8')
const store = read('src/routes/authorStore.routes.js')
const income = read('src/routes/adminIncome.routes.js')
const workflow = read('src/controllers/adminAuthorStoreWithdrawalWorkflow.controller.js')
const gate = read('src/services/storyPayoutPageAccessV2.service.js')
const routes = [
  ['/admin/withdrawals', 'getAdminAuthorStoreWithdrawals'],
  ['/admin/withdrawals/:withdrawalId/transfer-record', 'recordAdminAuthorStoreTransfer'],
  ['/admin/withdrawals/:withdrawalId/receipt/init','initAdminAuthorStoreReceipt'],
  ['/admin/withdrawals/:withdrawalId/receipt/finalize','finalizeAdminAuthorStoreReceipt'],
  ['/admin/withdrawals/:withdrawalId/receipt','uploadAdminAuthorStoreReceipt'],
  ['/admin/withdrawals/:withdrawalId/receipt','getAdminAuthorStoreReceipt'],
  ['/admin/withdrawals/:withdrawalId/status','updateAdminAuthorStoreWithdrawalStatus'],
]
function route(source,path,handler){
  const entries = [...source.matchAll(/router\.(?:get|post|patch)\(\s*'([^']+)'\s*,([\s\S]*?)\)\s*(?:\n|$)/g)]
  const match = entries.filter(x=>x[1]===path && x[2].trim().endsWith(handler));assert.equal(match.length,1,`${path} ${handler}`);return match[0][2].split(',').map(s=>s.trim())
}
for(const [path,handler] of routes) test(`Store ${handler} requires the shared owner grant`,()=>{
  const chain=route(store,path,handler);assert.ok(chain.indexOf('requireAdmin')>=0);assert.ok(chain.indexOf('requireStoryPayoutPageV2')>chain.indexOf('requireAdmin'));assert.ok(chain.indexOf('requireStoryPayoutPageV2')<chain.indexOf(handler))
})
test('Excel is protected and notification route remains independent',()=>{
  const chain=route(income,'/author-store-withdrawals/excel','getAdminAuthorStoreWithdrawalExcel');assert.ok(chain.indexOf('requireStoryPayoutPageV2')>chain.indexOf('requireAdmin'));
  const notice=route(store,'/admin/withdrawal-notifications','getAdminAuthorStoreWithdrawalNotifications');assert.ok(notice.includes('requireAdmin'));assert.ok(!notice.includes('requireStoryPayoutPageV2'))
})
test('capability is advertised by unlock and existing grant lifetime is retained',()=>{
  assert.match(gate,/expires_in_seconds:TTL,withdrawal_shared_access_ready:true/);assert.match(gate,/const TTL = 15 \* 60/);assert.match(gate,/jwt\.verify\(token,key\(\)/);assert.match(gate,/req\.storyPayoutPageAccess = \{owner:ids\.owner, expiresAt:claims\.exp\*1000\}/)
})
// Execute only the exact dependency-free helper from the trusted local source.
const helper = workflow.match(/export async function verifyStoreOwnerPin\(req, res, id\) \{[\s\S]*?\n\}/)?.[0]
assert.ok(helper)
const verify = (await import('data:text/javascript,'+encodeURIComponent(helper))).verifyStoreOwnerPin
const owner={role:'owner',admin_id:'owner-1'}
function response(){return {code:0,body:null,status(code){this.code=code;return this},json(body){this.body=body;return this}}}
test('verified current grant authorizes an owner without asking for PIN',async()=>{
  const res=response();assert.equal(await verify({admin:owner,storyPayoutPageAccess:{owner:'owner-1',expiresAt:Date.now()+60000}},res,'x'),true);assert.equal(res.code,0)
})
for(const [label,req] of Object.entries({missing:{admin:owner},expired:{admin:owner,storyPayoutPageAccess:{owner:'owner-1',expiresAt:1}},wrongOwner:{admin:owner,storyPayoutPageAccess:{owner:'other',expiresAt:Date.now()+60000}},nonOwner:{admin:{...owner,role:'admin'},storyPayoutPageAccess:{owner:'owner-1',expiresAt:Date.now()+60000}},rawPin:{admin:owner,body:{passkey_pin:'123456'}},bodyForgery:{admin:owner,body:{storyPayoutPageAccess:{owner:'owner-1',expiresAt:Date.now()+60000}}}})) test(`reject ${label}`,async()=>{
  const res=response();assert.equal(await verify(req,res,'x'),false);assert.equal(res.code,403);assert.equal(res.body.code,'PAYOUT_PAGE_LOCKED')
})

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyTelegramIdentity, authorizeWithdrawalOperator } from '../src/telegramWithdrawal/telegramIdentity.js';
const botToken='test-only-token'; const now=1700000000000;
function signed(date=now/1000){const p=new URLSearchParams({auth_date:String(date),user:JSON.stringify({id:123}),query_id:'test'});const check=[...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update(check).digest('hex'));return p.toString();}
test('valid identity',()=>assert.equal(verifyTelegramIdentity(signed(),{botToken,now}).telegramUserId,123));
test('tampered identity',()=>assert.throws(()=>verifyTelegramIdentity(signed().replace('123','124'),{botToken,now})));
test('expired identity',()=>assert.throws(()=>verifyTelegramIdentity(signed(now/1000-301),{botToken,now})));
test('duplicate fields',()=>assert.throws(()=>verifyTelegramIdentity(signed()+'&auth_date=1',{botToken,now})));
const options={botToken,now,chatId:'-100123',getChatMember:async()=>({status:'administrator',user:{id:123}}),resolveAdmin:async()=>({id:'admin-1',active:true,canManageWithdrawals:true})};
test('mapped administrator',async()=>assert.equal((await authorizeWithdrawalOperator(signed(),options)).adminId,'admin-1'));
test('unmapped administrator denied',async()=>assert.rejects(authorizeWithdrawalOperator(signed(),{...options,resolveAdmin:async()=>null})));
test('ordinary member denied',async()=>assert.rejects(authorizeWithdrawalOperator(signed(),{...options,getChatMember:async()=>({status:'member',user:{id:123}})})));

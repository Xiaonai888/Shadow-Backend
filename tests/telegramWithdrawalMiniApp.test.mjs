import test from 'node:test';import assert from 'node:assert/strict';
import {parseWithdrawalStart,buildWithdrawalMiniAppLink} from '../src/telegramWithdrawal/miniAppStart.js';
import {miniAppPage} from '../src/telegramWithdrawal/miniAppPage.js';
const id='12345678-1234-1234-1234-123456789abc';
test('approve and reject launch parameters',()=>{for(const mode of ['approve','reject'])assert.deepEqual(parseWithdrawalStart(`${mode}_${id}`),{id,mode});});
test('invalid launch rejected',()=>{for(const value of ['','paid_'+id,'approve_bad','approve_'+id+'/'])assert.throws(()=>parseWithdrawalStart(value));});
test('Telegram direct link',()=>assert.equal(buildWithdrawalMiniAppLink({bot:'ShadowWithdrawalNotifyBot',app:'withdrawal',id,mode:'approve'}),`https://t.me/ShadowWithdrawalNotifyBot/withdrawal?startapp=approve_${id}`));
test('invalid bot configuration',()=>assert.throws(()=>buildWithdrawalMiniAppLink({bot:'evil.com/',app:'withdrawal',id,mode:'approve'})));
test('shell has no financial data',()=>{assert.match(miniAppPage(),/telegram-web-app.js/);assert.match(miniAppPage(),/miniAppClient.js/);assert.doesNotMatch(miniAppPage(),/botToken|adminToken/);});

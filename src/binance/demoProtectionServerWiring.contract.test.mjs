import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./demoProtectionServerWiring.mjs',import.meta.url),'utf8');
test('no timer or order submission in server wiring',()=>assert.doesNotMatch(source,/setInterval|setTimeout|submitOrder|reserveOrder|placeOrder/));
test('both explicit feature flags required',()=>{assert.match(source,/SHADOW_BINANCE_DEMO_ENABLED==='true'&&env.BINANCE_DEMO_PROTECTION_PREVIEW==='true'/);});

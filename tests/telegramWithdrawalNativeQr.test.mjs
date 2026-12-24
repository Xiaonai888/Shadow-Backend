import test from 'node:test';import assert from 'node:assert/strict';import {nativeQrButton,nativeQrPhoto} from '../src/telegramWithdrawal/nativeQr.js';import {deliverWithdrawalQr} from '../src/telegramWithdrawal/qrDelivery.js';
const id='e7d3b5fd-0c04-4e79-9314-b49eedd585c1';const row={id,status:'approved',amount_usd:15,payment_method_snapshot:{qr_image_url:'https://example.com/qr.png'}};
test('callback only',()=>assert.deepEqual(nativeQrButton(id),{text:'📷 View QR',callback_data:`wdqr:${id}`}));
test('reject invalid id',()=>assert.throws(()=>nativeQrButton('bad')));
test('closed request rejected',()=>assert.throws(()=>nativeQrPhoto({...row,status:'paid'})));
test('unsafe URL rejected',()=>assert.throws(()=>nativeQrPhoto({...row,payment_method_snapshot:{qr_image_url:'http://example.com'}})));
test('native photo delivery',async()=>{let args;await deliverWithdrawalQr(async(...a)=>{args=a},'-100123',row);assert.equal(args[0],'sendPhoto');assert.equal(args[1].photo,row.payment_method_snapshot.qr_image_url)});

import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerGuestTokenCodec,SELLER_GUEST_COOKIE} from '../services/sellerGuestToken.service.js'
const now=Date.UTC(2026,11,6),secret=Buffer.alloc(32,7),TTL=30*86400*1000
const setup=(overrides={})=>createSellerGuestTokenCodec({secret,now:()=>now,...overrides})
test('requires dedicated strong key',()=>{assert.throws(()=>setup({secret:Buffer.alloc(31)}));assert.throws(()=>setup({secret:'text'}))})
test('issued token verifies and uses opaque digest',()=>{const c=setup(),v=c.issue();assert.deepEqual(c.verify(v.token),{digest:v.digest,expiresAt:v.expiresAt});assert.match(v.digest,/^[a-f0-9]{64}$/);assert.ok(!v.token.includes(v.digest));assert.equal(Date.parse(v.expiresAt),now+TTL)})
test('random tokens are distinct',()=>{const c=setup();assert.notEqual(c.issue().digest,c.issue().digest)})
test('stable across instances with same secret',()=>{const v=setup().issue();assert.equal(setup().verify(v.token).digest,v.digest)})
test('reject other signing key',()=>{const v=setup().issue();assert.equal(setup({secret:Buffer.alloc(32,8)}).verify(v.token),null)})
test('reject tampered nonce expiry and signature',()=>{const c=setup(),v=c.issue(),p=v.token.split('.');for(const i of [1,2,3]){const q=[...p];q[i]=(q[i][0]==='A'?'B':'A')+q[i].slice(1);assert.equal(c.verify(q.join('.')),null)}})
test('expiry cannot renew on read or serialization',()=>{const v=setup().issue();const c=setup({now:()=>now+TTL});assert.equal(c.verify(v.token),null);assert.throws(()=>c.cookieHeader(v.token))})
test('reject token implausibly far in future',()=>{const v=setup({now:()=>now+1000}).issue();assert.equal(setup().verify(v.token),null)})
test('cookie host prefix and security attributes',()=>{const c=setup(),v=c.issue(),h=c.cookieHeader(v.token);assert.match(h,/; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=None$/);assert.ok(!h.includes('Domain='));assert.ok(h.startsWith('__Host-'))})
test('cookie max age decreases without renewal',()=>{const v=setup().issue();assert.match(setup({now:()=>now+5000}).cookieHeader(v.token),/Max-Age=2591995;/)})
test('cookie parser rejects duplicates, invalid and oversized header',()=>{const c=setup(),v=c.issue(),h=`${SELLER_GUEST_COOKIE}=${v.token}`;assert.equal(c.readCookie('abc=1; '+h).digest,v.digest);assert.equal(c.readCookie(h+'; '+h),null);assert.equal(c.readCookie(SELLER_GUEST_COOKIE+'=bad'),null);assert.equal(c.readCookie('x'.repeat(17000)+h),null)})
test('reject invalid input and entropy',()=>{const c=setup();for(const t of [null,{},'', 'a'.repeat(200)])assert.equal(c.verify(t),null);assert.throws(()=>setup({entropy:()=>Buffer.alloc(31)}).issue())})

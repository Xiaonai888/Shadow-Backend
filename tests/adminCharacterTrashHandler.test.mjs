import test from 'node:test'
import assert from 'node:assert/strict'
import {handleAdminCharacterTrash} from '../src/routes/adminCharacterTrashHandler.mjs'
function response(){return {headers:{},set(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(x){this.body=x;return this}}}
test('returns data and prevents caching',async()=>{const res=response();await handleAdminCharacterTrash(async q=>({ok:true,page:q.page}))({query:{page:2}},res);assert.equal(res.body.page,2);assert.equal(res.headers['Cache-Control'],'private, no-store')})
test('failure is explicit and does not leak details',async()=>{const res=response();await handleAdminCharacterTrash(async()=>{throw Error('private secret')})({query:{}},res);assert.equal(res.code,503);assert.equal(res.body.code,'ADMIN_CHARACTER_TRASH_UNAVAILABLE');assert.ok(!JSON.stringify(res.body).includes('secret'))})

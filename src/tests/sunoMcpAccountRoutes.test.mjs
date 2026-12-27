import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../routes/adminSunoConnection.routes.js',import.meta.url),'utf8')
test('account tool and disconnect endpoints require owner authentication and limits',()=>{
 for(const path of ['/account/status/:id','/account/disconnect/:id','/account/tool/:id']) {
  const line=source.split('\n').find(l=>l.includes("'"+path+"'"))
  assert.ok(line,'route missing: '+path)
  assert.ok(line.includes('requireAdminSession'),path+' must require session')
  assert.ok(line.includes('requireOwner'),path+' must require owner')
 }
 assert.match(source,/flow\.invokeAccount\(/)
 assert.match(source,/flow\.disconnectAccount\(/)
})

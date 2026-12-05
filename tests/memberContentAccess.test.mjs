import test from 'node:test'
import assert from 'node:assert/strict'
import { hasReaderBearer, isMemberContentRequest, memberContentProtectionEnabled } from '../src/services/seo/memberContentPolicy.service.js'
import { createMemberContentAccess } from '../src/middleware/memberContentAccess.middleware.js'
import { createMemberContentLimits } from '../src/middleware/memberContentLimits.middleware.js'

const token = 'Bearer abc.def.ghi'
const protectedPath = '/api/public/stories/123/episodes/456'
function harness({ path = protectedPath, method = 'GET', authorization, enabled = true, auth = 'valid', ipBlocked = false, accountBlocked = false } = {}) {
  const calls = []
  const headers = new Map()
  const req = { path, method, headers: { authorization } }
  const res = { statusCode: 200, headersSent: false, setHeader(k,v) { headers.set(k,v) }, status(s) { this.statusCode = s; return this }, json(body) { this.body=body; this.headersSent=true; return this } }
  const gate = createMemberContentAccess({
    enabled: () => enabled,
    ipLimiter(_req,res,next) { calls.push('ip'); return ipBlocked ? res.status(429).json({}) : next() },
    requireUser(req,res,next) { calls.push('auth'); if (auth === 'invalid') return res.status(401).json({}); if (auth === 'error') return Promise.reject(new Error('auth failed')); if (auth === 'valid') req.user={type:'reader',user_id:'r1'}; return next() },
    accountLimiter(_req,res,next) { calls.push('account'); return accountBlocked ? res.status(429).json({}) : next() },
  })
  const done = gate(req,res,error=>calls.push(error ? `error:${error.message}` : 'next'))
  return { calls, headers, res, done }
}

test('flag is off unless explicitly true', () => { for (const v of [undefined,'false','TRUE','1']) assert.equal(memberContentProtectionEnabled({SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED:v}),false); assert.equal(memberContentProtectionEnabled({SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED:'true'}),true) })
test('matches actual story, episode, list, exclusive, updates paths including HEAD and case', () => { for (const path of ['/api/public/stories','/api/public/stories/','/API/Public/Stories/123','/api/public/stories/123/recommendations',protectedPath,'/api/public/shadow-exclusive/stories/123','/api/public/weekly-updates','/api/public/story-updates/','/api/public/latest-episodes']) assert.equal(isMemberContentRequest({method:'HEAD',path}),true,path) })
test('does not block unrelated routes or preflight', () => { for (const path of ['/api/public/apps','/api/public/stories-other','/api/reader/login','/api/admin/stories','/api/public/discover-special-promotion/active']) assert.equal(isMemberContentRequest({method:'GET',path}),false); assert.equal(isMemberContentRequest({method:'OPTIONS',path:protectedPath}),false) })
test('bearer screening does not claim authentication', () => { assert.equal(hasReaderBearer({headers:{authorization:token}}),true); for (const authorization of [undefined,'Basic x','Bearer x','Bearer a.b.c.d','Bearer a.b.c\n','Bearer '+ 'a'.repeat(9000)+'.b.c', [token]]) assert.equal(hasReaderBearer({headers:{authorization}}),false) })
test('disabled gate preserves existing path behavior',()=>{const h=harness({enabled:false});assert.deepEqual(h.calls,['next']);assert.equal(h.headers.size,0)})
test('guest rejected before auth and story handlers',()=>{const h=harness();assert.deepEqual(h.calls,['ip']);assert.equal(h.res.statusCode,401);assert.equal(h.headers.get('Cache-Control'),'private, no-store');assert.match(h.headers.get('X-Robots-Tag'),/noindex/)})
test('ip limit executes before session validation',()=>{const h=harness({authorization:token,ipBlocked:true});assert.deepEqual(h.calls,['ip']);assert.equal(h.res.statusCode,429)})
test('invalid token stops before account limiter',()=>{const h=harness({authorization:token,auth:'invalid'});assert.deepEqual(h.calls,['ip','auth']);assert.equal(h.res.statusCode,401)})
test('successful auth passes through account limit and keeps original handler',()=>{const h=harness({authorization:token});assert.deepEqual(h.calls,['ip','auth','account','next'])})
test('account limit prevents downstream reads',()=>{const h=harness({authorization:token,accountBlocked:true});assert.deepEqual(h.calls,['ip','auth','account']);assert.equal(h.res.statusCode,429)})
test('missing verified reader identity fails closed',()=>{const h=harness({authorization:token,auth:'missing'});assert.deepEqual(h.calls,['ip','auth']);assert.equal(h.res.statusCode,403)})
test('async middleware failure goes to Express error handler',async()=>{const h=harness({authorization:token,auth:'error'});await h.done;assert.deepEqual(h.calls,['ip','auth','error:auth failed'])})
test('limits reuse default IP key and one account key across URLs',()=>{const configs=[];const middleware=()=>{};createMemberContentLimits(config=>{configs.push(config);return middleware});assert.equal(configs[0].keyGenerator,undefined);assert.equal(configs[0].limit,600);assert.equal(configs[1].limit,180);assert.equal(configs[1].keyGenerator({path:'/story/1',user:{user_id:'r1'}}),configs[1].keyGenerator({path:'/story/2',user:{user_id:'r1'}}));assert.equal(configs[1].passOnStoreError,false)})
test('factory rejects missing dependencies and invalid limits',()=>{assert.throws(()=>createMemberContentAccess({}),TypeError);assert.throws(()=>createMemberContentLimits(()=>{}, {windowMs:0,ip:600,account:180}),TypeError)})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createProtectionReportMonitor } from '../src/services/protectionReport.service.js'
import { protectionRuleFor } from '../src/services/protectionReportRules.service.js'
test('historical read does not discard newer observations',()=>{
 const end=Date.UTC(2026,11,26,8),m=createProtectionReportMonitor({clock:()=>end-900001})
 const rule=protectionRuleFor('GET','/api/books/episodes/abc')
 for(const now of [end-1000,end+1000])m.observe({rule,status:200,auth:'no_authorization',payload:'content_field_present',memberEnabled:true,closeReason:'finish',now})
 assert.equal(m.snapshot({minutes:15,now:end-1}).summary.requests,1)
 assert.equal(m.snapshot({minutes:15,now:end+1000}).summary.requests,2)
})

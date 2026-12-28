import test from 'node:test'
import assert from 'node:assert/strict'
import {buildContentTrafficReport} from './growthReport.service.js'
const date='2026-12-25';const row={date,content_traffic:{date,content_status:'observed',traffic_status:'observed',new_episodes:4,publishing_authors:2,visitor_sessions:3,traffic_sources:{social:3}}};
test('complete day aggregates content and traffic',()=>{const x=buildContentTrafficReport([row],date,date,1);assert.equal(x.new_episodes,4);assert.equal(x.publishing_authors_daily_mean,2);assert.equal(x.traffic_sources.social,3)})
test('missing days are not zero or complete totals',()=>{const x=buildContentTrafficReport([row],'2026-12-24',date,2);assert.equal(x.new_episodes,null);assert.equal(x.visitor_sessions,null);assert.equal(x.content_observed_days,1)})
test('legacy snapshot stays unavailable',()=>{assert.equal(buildContentTrafficReport([{date}],date,date,1).traffic_sources,null)})
test('partial traffic does not hide observed content',()=>{const x=buildContentTrafficReport([{date,content_traffic:{...row.content_traffic,traffic_status:'partial',visitor_sessions:null,traffic_sources:null}}],date,date,1);assert.equal(x.new_episodes,4);assert.equal(x.visitor_sessions,null)})

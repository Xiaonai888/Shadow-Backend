import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeContentTraffic,createContentTrafficService} from './contentTraffic.service.js'
const day='2026-12-27', row={date:day,new_episodes:3,publishing_authors:2,visitor_sessions:4,traffic_sources:{social:4},content_status:'observed',traffic_status:'observed'}
test('aggregate only and zero buckets',()=>assert.equal(normalizeContentTraffic(row,day).traffic_sources.search,0))
test('reject inconsistent counts',()=>assert.throws(()=>normalizeContentTraffic({...row,visitor_sessions:5},day)))
test('reject raw source keys',()=>assert.throws(()=>normalizeContentTraffic({...row,traffic_sources:{secret:4}},day)))
test('partial remains null',()=>assert.equal(normalizeContentTraffic({...row,new_episodes:null,publishing_authors:null,content_status:'partial'},day).new_episodes,null))
test('cache and concurrent dedup',async()=>{let calls=0;const s=createContentTrafficService({clock:()=>Date.parse('2026-12-28T12:00:00Z'),db:{rpc:async()=>{calls++;return {data:row}}}});await Promise.all([s.read(day),s.read(day)]);await s.read(day);assert.equal(calls,1)})

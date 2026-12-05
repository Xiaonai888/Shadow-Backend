import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyMigrationRow,migrateLegacyRow } from '../src/services/authorCharacterLegacyMigrationPolicy.service.mjs'
const key='author-characters/profile/owner_1/1700000000000-ab123456-1234-1234-1234-123456789abc.webp',legacyBase='https://media.example.com'
const row={url:legacyBase+'/'+key,object_key:key,author_id:'owner_1',kind:'profile',bytes:20,state:'attached'}
function image(last=0){const bytes=Buffer.alloc(20);bytes.write('RIFF');bytes.writeUInt32LE(12,4);bytes.write('WEBPVP8 ',8);bytes[19]=last;return {bytes,contentType:'image/webp'}}
function setup(src=image(),dest=null){let writes=0;const opts={legacyBase,readPublic:async()=>src,readPrivate:async()=>dest,createPrivate:async(_key,bytes)=>{writes++;dest={bytes,contentType:'image/webp'}},stillEligible:async()=>true};return {opts,writes:()=>writes}}
test('strict legacy reference',()=>{assert.deepEqual(legacyMigrationRow(row,legacyBase),{key,bytes:20});for(const bad of [{...row,url:'https://evil.example/'+key},{...row,author_id:'another'},{...row,state:'retired'},{...row,object_key:'other'},{...row,url:'https://character-media.invalid/'+key}])assert.throws(()=>legacyMigrationRow(bad,legacyBase))})
test('default check never writes',async()=>{let s=setup();assert.equal(await migrateLegacyRow(row,s.opts),'COPY_REQUIRED');assert.equal(s.writes(),0)})
test('copy and verify, second run no write',async()=>{let s=setup();assert.equal(await migrateLegacyRow(row,{...s.opts,copy:true}),'COPIED_AND_VERIFIED');assert.equal(await migrateLegacyRow(row,{...s.opts,copy:true}),'VERIFIED_COPY');assert.equal(s.writes(),1)})
test('existing mismatched private bytes never overwritten',async()=>{let s=setup(image(),image(1));await assert.rejects(migrateLegacyRow(row,{...s.opts,copy:true}),/PRIVATE_CONTENT_CONFLICT/);assert.equal(s.writes(),0)})
test('missing public with private is not verified',async()=>{let s=setup(null,image());assert.equal(await migrateLegacyRow(row,{...s.opts,copy:true}),'PRIVATE_ONLY_UNVERIFIED');assert.equal(s.writes(),0)})
test('missing both fails',async()=>{let s=setup(null,null);await assert.rejects(migrateLegacyRow(row,s.opts),/MISSING_BOTH_OBJECTS/)})
test('invalid WebP rejected',async()=>{let s=setup({bytes:Buffer.alloc(20),contentType:'image/webp'});await assert.rejects(migrateLegacyRow(row,{...s.opts,copy:true}),/INVALID_WEBP_OBJECT/);assert.equal(s.writes(),0)})
test('database row changed before copy',async()=>{let s=setup(),n=0;s.opts.stillEligible=async()=>++n===1;await assert.rejects(migrateLegacyRow(row,{...s.opts,copy:true}),/ROW_CHANGED/);assert.equal(s.writes(),0)})
test('failed verification fails closed',async()=>{let s=setup();s.opts.createPrivate=async()=>{};await assert.rejects(migrateLegacyRow(row,{...s.opts,copy:true}),/COPY_VERIFICATION_FAILED/)})

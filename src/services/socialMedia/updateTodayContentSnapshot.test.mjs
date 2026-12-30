import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodayContentSnapshot as create,readUpdateTodayContentSnapshot as read} from './updateTodayContentSnapshot.service.js'
const storyId='11111111-1111-4111-8111-111111111111',episodeId='22222222-2222-4222-8222-222222222222'
const identity={storyId,episodeId,language:'km'}
const input=()=>({kind:'update',language:'km',format:'cover',caption:'ភាគថ្មី',captionId:null,stories:[{id:storyId,episodeId,title:'Story',url:`https://www.shadowerabook.site/story/${storyId}`}],photos:['https://cdn.example.org/cover.jpg']})
test('round trip preserves canonical content and strips unrelated fields',()=>{const c=input();c.token='secret';c.stories[0].content='private';const s=create(c,identity);assert.deepEqual(read(JSON.parse(JSON.stringify(s)),identity),s);assert.equal(s.token,undefined);assert.equal(s.stories[0].content,undefined);c.photos[0]='changed';assert.equal(s.photos[0],'https://cdn.example.org/cover.jpg');assert.ok(Object.isFrozen(s.photos))})
test('rejects mismatched identity, language and unknown version',()=>{assert.throws(()=>create(input(),{...identity,language:'en'}));assert.throws(()=>create(input(),{...identity,episodeId:storyId}));assert.throws(()=>read({...input(),version:2},identity))})
test('rejects unsafe media and invalid counts',()=>{for(const photos of [[],['http://cdn.example.org/a'],['https://user:pass@cdn.example.org/a'],['https://cdn.example.org/a','https://cdn.example.org/b']])assert.throws(()=>create({...input(),photos},identity))})
test('accepts bounded manga album and rejects duplicates',()=>{const photos=['a','b','c'].map(x=>`https://cdn.example.org/${x}.jpg`);assert.equal(create({...input(),format:'manga_preview',photos},identity).photos.length,3);assert.throws(()=>create({...input(),format:'manga_preview',photos:[photos[0],photos[0],photos[1]]},identity))})

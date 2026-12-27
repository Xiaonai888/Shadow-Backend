import test from 'node:test';import assert from 'node:assert/strict';import {songArguments} from '../services/sunoMcpSongArguments.js';
const id='75322d76-b46f-41aa-a197-e955cc911059',link='https://suno.com/song/'+id;
const tools=(key,required=[key])=>[{name:'audio-download',inputSchema:{type:'object',properties:{[key]:{type:'string'}},required}}];
test('maps known id field',()=>assert.deepEqual(songArguments(tools('songId'),link),{songId:id}));
test('maps known URL field without tracking',()=>assert.deepEqual(songArguments(tools('song_url'),link+'?sh=abc'),{song_url:link}));
test('rejects external and short links',()=>{for(const l of ['https://evil.test/song/'+id,'https://suno.com/s/abc'])assert.throws(()=>songArguments(tools('songId'),l),/SUNO_SONG_LINK_INVALID/)});
test('fails closed on unknown or extra required schema',()=>{for(const t of [tools('unknown'),tools('songId',['songId','format'])])assert.throws(()=>songArguments(t,link),/SUNO_SONG_SCHEMA_UNSUPPORTED/)});

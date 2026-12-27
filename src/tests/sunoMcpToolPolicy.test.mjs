import test from 'node:test'
import assert from 'node:assert/strict'
import { listAllowedSunoTools,validateSunoToolCall, safeSunoToolName } from '../services/sunoMcpToolPolicy.js'
const tool={name:'audio-download',inputSchema:{type:'object',required:['songId'],properties:{songId:{type:'string',maxLength:64}}}}
test('only approved discovered provider tools are exposed',()=>{
 const all=listAllowedSunoTools([tool,{name:'super-admin',inputSchema:{type:'object'}},tool])
 assert.deepEqual(all.map(x=>x.name),['audio-download'])
 assert.throws(()=>safeSunoToolName('super-admin'),/SUNO_TOOL_NOT_ALLOWED/)
})
test('required provider tool arguments are enforced',()=>{
 const all=listAllowedSunoTools([tool]); assert.deepEqual(validateSunoToolCall(all,'audio-download',{songId:'song123'}),{songId:'song123'})
 assert.throws(()=>validateSunoToolCall(all,'audio-download',{}),/SUNO_TOOL_ARGUMENT_REQUIRED/)
 assert.throws(()=>validateSunoToolCall(all,'audio-download',{songId:'123',extra:'invalid'}),/SUNO_TOOL_ARGUMENT_UNSUPPORTED/)
 assert.throws(()=>validateSunoToolCall(all,'audio-download',{songId:123}),/SUNO_TOOL_ARGUMENT_INVALID/)
})
test('untrusted URLs are not allowed in URI arguments',()=>{
 const t=listAllowedSunoTools([{name:'audio-retrieve',inputSchema:{type:'object',properties:{url:{type:'string',format:'uri'}},required:['url']}}])
 assert.throws(()=>validateSunoToolCall(t,'audio-retrieve',{url:'http://127.0.0.1/internal'}),/SUNO_TOOL_URL_NOT_ALLOWED/)
 assert.deepEqual(validateSunoToolCall(t,'audio-retrieve',{url:'https://suno.com/song/abc'}),{url:'https://suno.com/song/abc'})
})
test('unknown provider schema fails closed',()=>{
 const t=listAllowedSunoTools([{name:'audio-retrieve',inputSchema:{type:'object',properties:{song:{$ref:'#/definitions/song'}}}}])
 assert.throws(()=>validateSunoToolCall(t,'audio-retrieve',{song:'x'}),/SUNO_TOOL_SCHEMA_UNSUPPORTED/)
})

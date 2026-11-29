import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowAcademyRetrieval,normalizeAcademySearch} from '../src/services/shadowAi/academy/shadowAcademyRetrieval.service.js'
import {createShadowAcademyDocumentInput} from '../src/services/shadowAi/academy/shadowAcademyDocumentInput.js'
import {normalizeAcademyKnowledge} from '../src/services/shadowAi/academy/shadowAcademyKnowledgeInput.js'

const query={query:'របៀបអានរឿង',language:'km',category:'support'}
const row={source_id:'d86e6b2a-12bc-4f30-a789-013456789abc',version:2,chunk_no:1,category:'support',language:'km',kind:'qa',title:'Reader guide',question:'របៀបអានរឿង',body:'ចូលទៅទំព័ររឿង',score:1,exact_question:true}
function mock(data,error=null){const calls=[];return {calls,db:{rpc(name,args){calls.push({name,args});return {abortSignal(signal){assert.ok(signal instanceof AbortSignal);return Promise.resolve({data,error})}}}}}}
const txt={filename:'guide.txt',mime:'text/plain',buffer:Buffer.from('ការណែនាំអ្នកអាន\n\nReader guide'),title:'Guide',category:'support',language:'multi'}

test('search normalizes text and limits',()=>{assert.deepEqual(normalizeAcademySearch({...query,query:'  របៀបអានរឿង  '}),{p_query:query.query,p_language:'km',p_category:'support',p_limit:5});for(const input of [{...query,limit:9},{...query,category:'preorder'},{...query,query:'a'},{...query,query:'\u0000abc'}])assert.throws(()=>normalizeAcademySearch(input),{statusCode:400})})
test('one bounded RPC returns source provenance',async()=>{const m=mock([row]);assert.deepEqual(await createShadowAcademyRetrieval(m).search(query),[row]);assert.equal(m.calls.length,1);assert.equal(m.calls[0].name,'shadow_ai_academy_search_v1')})
test('no search results stays empty',async()=>{assert.deepEqual(await createShadowAcademyRetrieval(mock([])).search(query),[])})
test('invalid row or scope fails closed',async()=>{for(const data of [[{...row,language:'en'}],[{...row,category:'preorder'}],[{...row,body:'a'.repeat(1601)}],Array(6).fill(row)])await assert.rejects(createShadowAcademyRetrieval(mock(data)).search(query),{statusCode:503})})
test('invalid requests do not query database',async()=>{const m=mock([]);await assert.rejects(createShadowAcademyRetrieval(m).search({...query,limit:100}),{statusCode:400});assert.equal(m.calls.length,0)})
test('RPC failure is not fabricated as empty results',async()=>{await assert.rejects(createShadowAcademyRetrieval(mock(null,{code:'XX000'})).search(query),{statusCode:503})})
test('UTF8 document produces input compatible with package one',async()=>{const input=await createShadowAcademyDocumentInput()(txt);assert.equal(input.text,txt.buffer.toString('utf8'));assert.equal(normalizeAcademyKnowledge(input).kind,'document')})
test('invalid UTF8, oversized and fake files rejected',async()=>{const prepare=createShadowAcademyDocumentInput();await assert.rejects(prepare({...txt,buffer:Buffer.from([0xff])}),{statusCode:422});await assert.rejects(prepare({...txt,buffer:Buffer.alloc(160001)}),{statusCode:400});await assert.rejects(prepare({...txt,filename:'bad.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),{statusCode:400})})
test('Word and PDF fail closed without extractors',async()=>{const prepare=createShadowAcademyDocumentInput();for(const file of [{filename:'guide.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from([80,75,3,4])},{filename:'guide.pdf',mime:'application/pdf',buffer:Buffer.from('%PDF-1.7')}])await assert.rejects(prepare({...txt,...file}),{statusCode:415})})
test('configured parser output must be bounded valid text',async()=>{const file={...txt,filename:'guide.pdf',mime:'application/pdf',buffer:Buffer.from('%PDF-1.7')};const prepare=createShadowAcademyDocumentInput({extractPdf:async(_,limits)=>{assert.equal(limits.maxOutputBytes,160000);return 'Extracted text'}});assert.equal((await prepare(file)).text,'Extracted text');await assert.rejects(createShadowAcademyDocumentInput({extractPdf:async()=> 'a'.repeat(160001)})(file),{statusCode:422})})

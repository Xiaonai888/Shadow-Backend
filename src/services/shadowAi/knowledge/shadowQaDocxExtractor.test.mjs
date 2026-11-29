import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { createShadowQaDocxExtractor,readShadowQaDocxXml } from './shadowQaDocxExtractor.js'
import { parseShadowQaWordText } from './shadowQaWordParser.js'

const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const tag=local=>({uri:ns,local})
const input=Buffer.from([80,75,3,4])
const xml=Buffer.from('fixture')
class FixtureParser extends EventEmitter{
  write(){
    const open=local=>this.emit('opentag',tag(local)),close=()=>this.emit('closetag')
    open('document');open('body')
    for(const text of ['Q: What is Shadow?','A: A reading platform.']){
      open('p');open('r');open('t');this.emit('text',text);close();close();close()
    }
    close();close();return this
  }
  close(){return this}
}
const entry=(name='word/document.xml',size=xml.length)=>({fileName:name,uncompressedSize:size,compressedSize:xml.length,generalPurposeBitFlag:0,compressionMethod:0})
function fakeZip(entries,body=xml){
  return {fromBuffer(_buffer,options,cb){
    assert.equal(options.lazyEntries,true);assert.equal(options.validateEntrySizes,true)
    const zip=new EventEmitter();zip.entryCount=entries.length;let cursor=0,closed=false
    zip.close=()=>{closed=true}
    zip.readEntry=()=>queueMicrotask(()=>{if(!closed)cursor<entries.length?zip.emit('entry',entries[cursor++]):zip.emit('end')})
    zip.openReadStream=(_entry,done)=>done(null,Readable.from([body]));cb(null,zip)
  }}
}
const extractor=(entries,body)=>createShadowQaDocxExtractor({yauzl:fakeZip(entries,body),SaxesParser:FixtureParser})
test('bounded extractor passes visible paragraphs to existing Q&A parser',async()=>{
  const result=await extractor([entry('other.xml'),entry()])(input)
  assert.deepEqual(parseShadowQaWordText(result),[{question:'What is Shadow?',answer:'A reading platform.',line:1}])
})
test('missing or duplicate document XML is rejected',async()=>{
  for(const entries of [[entry('other.xml')],[entry(),entry()]])await assert.rejects(extractor(entries)(input),{code:'SHADOW_AI_QA_WORD_INVALID'})
})
test('oversized or dishonest XML is rejected',async()=>{
  for(const e of [entry('word/document.xml',1048577),entry('word/document.xml',1)])await assert.rejects(extractor([e])(input),{code:'SHADOW_AI_QA_WORD_INVALID'})
})
test('invalid file and output cap are rejected',async()=>{
  await assert.rejects(extractor([entry()])(Buffer.from('not zip')),{code:'SHADOW_AI_QA_WORD_INVALID'})
  await assert.rejects(extractor([entry()])(input,{maxOutputBytes:10}),{code:'SHADOW_AI_QA_WORD_INVALID'})
})
test('doctype is rejected',()=>{
  class Bad extends FixtureParser{write(){this.emit('doctype','bad');return this}}
  assert.throws(()=>readShadowQaDocxXml(xml,{SaxesParser:Bad}),{code:'SHADOW_AI_QA_WORD_INVALID'})
})
test('actual ZIP and XML libraries parse a real OOXML fixture when installed',async t=>{
  let yauzl,SaxesParser
  try{yauzl=(await import('yauzl')).default;({SaxesParser}=await import('saxes'))}catch(e){if(e.code==='ERR_MODULE_NOT_FOUND'){t.skip('Production extraction libraries not installed');return}throw e}
  const fixture=Buffer.from('UEsDBBQAAAAIAMVVfV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAMVVfV2IAzlTkgAAANsAAAARAAAAd29yZC9kb2N1bWVudC54bWxtj9EKwjAMRX8l7AOW4YMPZU72CeKDz3Gt62BtShqp/r2rIIL4ci5JuNybvhjL0z24qPAIa8ymHBqvmgxinrwLlFtOLm63G0sg3UaZsbDYJDy5nJc4hxV3XbfHQEtshr6YK9tn1VQhFTqcDFw8KSwZzp4sl2OPdV8pb6Zfy2hgBHFktwxIK2mt0P6x4ScSv+8ML1BLAQIUAxQAAAAIAMVVfV2sbhJangAAANwAAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAxVV9XYgDOVOSAAAA2wAAABEAAAAAAAAAAAAAAIABzwAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAACAAIAgAAAAJABAAAAAA==','base64')
  const text=await createShadowQaDocxExtractor({yauzl,SaxesParser})(fixture)
  assert.deepEqual(parseShadowQaWordText(text),[{question:'What is Shadow?',answer:'A reading platform.',line:1}])
})

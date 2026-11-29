import { shadowAiError } from '../shadowAiPolicy.js'

const wordNamespaces=new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main'])
const maxFileBytes=2097152,maxXmlBytes=1048576,maxEntries=256,maxDepth=64,maxTags=50000
const failed=()=>shadowAiError('SHADOW_AI_QA_WORD_INVALID','Word document is invalid or exceeds extraction limits',422)

export function readShadowQaDocxXml(xml,{SaxesParser,maxOutputBytes=160000}={}){
  if(typeof SaxesParser!=='function'||!Buffer.isBuffer(xml)||!xml.length||xml.length>maxXmlBytes||!Number.isInteger(maxOutputBytes)||maxOutputBytes<1||maxOutputBytes>160000)throw failed()
  const parser=new SaxesParser({xmlns:true}),stack=[],parts=[]
  let bytes=0,tags=0,root=false,body=false,paragraphs=0
  const append=value=>{if(typeof value!=='string')throw failed();bytes+=Buffer.byteLength(value,'utf8');if(bytes>maxOutputBytes)throw failed();parts.push(value)}
  const word=tag=>wordNamespaces.has(tag?.uri)
  const excluded=tag=>word(tag)&&['del','moveFrom','instrText','drawing','pict','object','txbxContent'].includes(tag.local)
  const inBody=()=>stack.some(tag=>word(tag)&&tag.local==='body')
  const visible=()=>inBody()&&!stack.some(excluded)
  parser.on('error',()=>{throw failed()})
  parser.on('doctype',()=>{throw failed()})
  parser.on('opentag',tag=>{
    if(++tags>maxTags||stack.length>=maxDepth)throw failed()
    if(!stack.length){if(root||!word(tag)||tag.local!=='document')throw failed();root=true}
    if(word(tag)&&tag.local==='body'&&stack.length===1){if(body)throw failed();body=true}
    stack.push(tag)
    if(visible()&&word(tag)&&stack.some(t=>word(t)&&t.local==='p')){
      if(tag.local==='tab')append('\t')
      if(['br','cr'].includes(tag.local))append('\n')
    }
  })
  parser.on('text',value=>{const tag=stack.at(-1);if(visible()&&word(tag)&&tag.local==='t'&&stack.some(t=>word(t)&&t.local==='p'))append(value)})
  parser.on('cdata',()=>{throw failed()})
  parser.on('closetag',()=>{const tag=stack.at(-1);if(visible()&&word(tag)&&tag.local==='p'){paragraphs++;append('\n')}stack.pop()})
  try{parser.write(new TextDecoder('utf-8',{fatal:true}).decode(xml)).close()}catch{throw failed()}
  const text=parts.join('').trim()
  if(!root||!body||stack.length||!paragraphs||!text)throw failed()
  return text
}

function readDocumentXml(buffer,yauzl){
  return new Promise((resolve,reject)=>{
    let zip,stream,settled=false,document=null,entries=0,found=false
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timeout);if(error)stream?.destroy();try{zip?.close()}catch{};error?reject(failed()):resolve(value)}
    const timeout=setTimeout(()=>finish(failed()),5000)
    try{yauzl.fromBuffer(buffer,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true},(error,file)=>{
      if(settled){try{file?.close()}catch{};return}
      if(error||!file)return finish(failed())
      zip=file
      zip.on('error',()=>finish(failed()))
      if(!Number.isSafeInteger(zip.entryCount)||zip.entryCount<1||zip.entryCount>maxEntries)return finish(failed())
      zip.on('end',()=>found&&document&&entries===zip.entryCount?finish(null,document):finish(failed()))
      zip.on('entry',entry=>{
        if(settled)return
        if(++entries>maxEntries||typeof entry.fileName!=='string')return finish(failed())
        if(entry.fileName!=='word/document.xml'){zip.readEntry();return}
        if(found||!Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<1||entry.uncompressedSize>maxXmlBytes||!Number.isSafeInteger(entry.compressedSize)||entry.compressedSize<1||entry.compressedSize>maxFileBytes||(entry.generalPurposeBitFlag&1)!==0||![0,8].includes(entry.compressionMethod))return finish(failed())
        found=true
        zip.openReadStream(entry,(err,reader)=>{
          if(settled){reader?.destroy();return}
          if(err||!reader)return finish(failed())
          stream=reader;let size=0;const chunks=[]
          reader.on('error',()=>finish(failed()))
          reader.on('data',chunk=>{if(settled)return;size+=chunk.length;if(size>maxXmlBytes||size>entry.uncompressedSize)return finish(failed());chunks.push(chunk)})
          reader.on('end',()=>{if(settled)return;if(size!==entry.uncompressedSize)return finish(failed());document=Buffer.concat(chunks,size);stream=null;zip.readEntry()})
        })
      })
      zip.readEntry()
    })}catch{finish(failed())}
  })
}

export function createShadowQaDocxExtractor({yauzl,SaxesParser}={}){
  if(typeof yauzl?.fromBuffer!=='function'||typeof SaxesParser!=='function')throw new TypeError('ZIP and XML parsers required')
  return async function extractDocx(buffer,{maxOutputBytes=160000}={}){
    if(!Buffer.isBuffer(buffer)||buffer.length<4||buffer.length>maxFileBytes||!buffer.subarray(0,4).equals(Buffer.from([80,75,3,4]))||!Number.isInteger(maxOutputBytes)||maxOutputBytes<1||maxOutputBytes>160000)throw failed()
    return readShadowQaDocxXml(await readDocumentXml(buffer,yauzl),{SaxesParser,maxOutputBytes})
  }
}

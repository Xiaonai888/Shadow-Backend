const FORMAT='shadow_chat_story_v1'
const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'})
const MAX_INPUT=1000000
const clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/gu,' ').trim():''
const order=value=>{const n=Number(value?.sort_order??0);return Number.isFinite(n)?n:0}
function truncate(value,limit){
  let out=''
  for(const {segment} of segmenter.segment(value)){
    if(out.length+segment.length>limit)break
    out+=segment
  }
  return out.trimEnd()
}
export function chatStoryPreviewLines(value){
  try{
    if(typeof value==='string'&&value.length>MAX_INPUT)return []
    const parsed=typeof value==='string'?JSON.parse(value):value
    if(!parsed||parsed.format!==FORMAT||!Array.isArray(parsed.messages))return []
    const names=new Map()
    for(const character of Array.isArray(parsed.characters)?parsed.characters:[]){
      const id=character?.id,name=clean(character?.nickname)
      if(typeof id==='string'&&name)names.set(id,truncate(name,80))
    }
    const lines=[]
    let total=0
    for(const message of [...parsed.messages].sort((a,b)=>order(a)-order(b))){
      if(!message||!['chat','aside'].includes(message.type))continue
      const body=clean(message.text)
      if(!body)continue
      const name=message.type==='chat'?names.get(message.character_id||message.characterId):null
      if(message.type==='chat'&&!name)continue
      const prefix=name?`${name} ៖ `:''
      total+=prefix.length+body.length+1
      if(total>MAX_INPUT)return []
      lines.push({prefix,body})
    }
    return lines
  }catch{return []}
}
export function extractChatStoryPreview(value,{budget=1000,percent=30,maxLines=15}={}){
  if(![budget,percent,maxLines].every(Number.isFinite))throw new TypeError('Invalid Chat Story excerpt limits')
  const lines=chatStoryPreviewLines(value)
  const ratio=Math.max(0,Math.min(30,percent))/100
  const lineLimit=Math.min(15,Math.max(0,Math.floor(maxLines)),Math.floor(lines.length*ratio))
  const total=lines.reduce((n,line,i)=>n+line.prefix.length+line.body.length+(i?1:0),0)
  const cap=Math.min(1000,Math.max(0,Math.floor(budget)))-3
  const allowed=Math.min(cap,Math.floor(total*ratio))
  if(allowed<=0||lineLimit===0)return ''
  let output=''
  for(const {prefix,body} of lines.slice(0,lineLimit)){
    const separator=output?'\n':''
    const remaining=allowed-output.length-separator.length-prefix.length
    if(remaining<=0)break
    if(body.length<=remaining){output+=separator+prefix+body;continue}
    if(output)break
    const part=truncate(body,remaining)
    if(part)output=prefix+part
    break
  }
  return output?`${output.trimEnd()}...`:''
}

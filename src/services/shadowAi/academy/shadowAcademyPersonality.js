export const ACADEMY_PERSONALITY_DEFAULT=Object.freeze({tone:'friendly',length:'auto',emoji:false,humor:false,follow_up:true})
const keys=Object.keys(ACADEMY_PERSONALITY_DEFAULT)
export function normalizeAcademyPersonality(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k))||!['friendly','professional','playful'].includes(value.tone)||!['auto','concise','detailed'].includes(value.length)||!['emoji','humor','follow_up'].every(k=>typeof value[k]==='boolean'))throw new TypeError('Invalid Academy personality')
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,value[k]])))
}
const phrases={
 km:['សួស្តី!','ជំរាបសួរ។','សួស្តី អ្នកស្រឡាញ់ការអាន!','តើអ្នកចង់ឱ្យខ្ញុំជួយអ្វី?','ខ្ញុំអាចជួយរករឿង ឬពន្យល់អំពី Shadow បាន។','រីករាយដែលបានជួយ។','អរគុណដែរ!','សៀវភៅថ្មីៗកំពុងរង់ចាំអ្នក។'],
 en:['Hi!','Hello.','Hey, story lover!','How can I help?','I can help find stories or explain Shadow features.','Happy to help.','You’re welcome!','There’s always another page to turn.'],
 zh:['你好！','您好。','嗨，爱读故事的朋友！','有什么可以帮你？','我可以帮你找故事或解释 Shadow 的功能。','很高兴能帮忙。','不客气！','还有新的篇章等着你。'],
 ko:['안녕하세요!','안녕하십니까.','안녕하세요, 이야기 애호가님!','무엇을 도와드릴까요?','작품 검색이나 Shadow 기능 안내를 도와드릴 수 있어요.','도움이 되어 기쁩니다.','천만에요!','다음 페이지가 기다리고 있어요.'],
 ja:['こんにちは！','こんにちは。','こんにちは、物語好きの方！','何かお手伝いしましょうか？','作品探しや Shadow の機能案内をお手伝いできます。','お役に立てて光栄です。','どういたしまして！','次のページも楽しみですね。'],
}
export function applyAcademyPersonality(reply,settings=ACADEMY_PERSONALITY_DEFAULT){
 const p=normalizeAcademyPersonality(settings)
 if(!reply||typeof reply!=='object')throw new TypeError('Academy reply required')
 if(reply.requires_existing_handler||!['greeting','thanks'].includes(reply.kind)||reply.understanding?.tone!=='neutral'||typeof reply.text!=='string'||!Object.hasOwn(phrases,reply.language))return reply
 if(keys.every(k=>p[k]===ACADEMY_PERSONALITY_DEFAULT[k]))return reply
 const t=phrases[reply.language], parts=[]
 if(reply.kind==='greeting'){
  parts.push(t[p.tone==='professional'?1:p.tone==='playful'?2:0])
  if(p.length==='detailed')parts.push(t[4])
  if(p.follow_up&&p.length!=='concise')parts.push(t[3])
 }else parts.push(t[p.tone==='professional'?5:6])
 if(p.tone==='playful'&&p.humor&&p.length!=='concise')parts.push(t[7])
 let text=parts.join(' ')
 if(p.emoji&&p.tone!=='professional')text+=' 📚'
 return {...reply,text,skill_applied:null,personality_applied:true}
}

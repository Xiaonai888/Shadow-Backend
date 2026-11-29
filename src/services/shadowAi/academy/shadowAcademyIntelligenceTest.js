const cases=Object.freeze([
 ['km','សួស្តី!','greeting'],['en','Hello!','greeting'],['zh','你好！','greeting'],['ko','안녕하세요','greeting'],['ja','こんにちは','greeting'],
 ['km','ចង់អានរឿងខ្លីៗ ចប់ហើយ','recommendation',{short:true,completed:true}],['en','Recommend me a free story, no spoilers','recommendation',{free:true,no_spoilers:true}],
 ['zh','可以推荐免费短篇吗？','recommendation',{free:true,short:true}],['ko','무료 작품 추천','recommendation',{free:true}],['ja','短い作品をおすすめして','recommendation',{short:true}],
 ['km','ជួយសង្ខេបរឿងនេះ កុំ spoil','summary',{no_spoilers:true}],['en','I forgot the title of a story','search'],['en','I paid but it is not working','payment_support'],['km','ខឹងណាស់ ចូលអត់បាន','support'],['en','How do I pre-order a book?','preorder'],['en','What is the capital of a fictional planet?','unknown'],['km','អរគុណ','thanks'],
])
export function runAcademyIntelligenceTest(engine){
 if(typeof engine?.respond!=='function')throw new TypeError('Academy test engine required')
 const results=cases.map(([language,message,intent,preferences],index)=>{
  let passed=false
  try{
   const result=engine.respond({message,language})
   passed=result?.kind===(intent==='preorder'?'protected_route':intent)&&result.language===language&&result.external_requests===0&&result.reader_fallback_enabled===false&&(intent==='preorder'?result.text===null&&result.requires_existing_handler===true:typeof result.text==='string'&&result.text.trim().length>0)&&Object.entries(preferences??{}).every(([key,value])=>result.understanding?.preferences?.[key]===value)
  }catch{}
  return {case_id:`academy_smoke_${index+1}`,language,expected_intent:intent,passed}
 })
 const passed=results.filter(row=>row.passed).length
 return {kind:'deterministic_regression_smoke',passed,total:results.length,score:Math.round(passed/results.length*100),results,measures_natural_language_quality:false,measures_semantic_mastery:false}
}

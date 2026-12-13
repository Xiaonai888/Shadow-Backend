import { pathToFileURL } from 'node:url'
const SITE='https://www.shadowerabook.site'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// Run manually AFTER approved edge activation. Exactly four requests, no crawl,
// no redirects, no authenticated API, no response bodies printed. Caller supplies public IDs.
export async function smokeSeoEdge({story,character,fetcher=fetch}={}){
 if(!UUID.test(story||'')||!UUID.test(character||''))throw Error('SEO_SMOKE_PUBLIC_IDS_REQUIRED')
 const checks=[['story sitemap','/sitemap-stories.xml','xml'],['character sitemap','/sitemap-characters.xml','xml'],['story preview','/story-preview/'+story,'html'],['character preview','/character-preview/'+character,'html']]
 const out=[]
 for(const [name,path,kind] of checks){
  try{
   const r=await fetcher(SITE+path,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Accept:kind==='xml'?'application/xml':'text/html'}})
   const type=r.headers.get('content-type')||'',robots=r.headers.get('x-robots-tag')||''
   let ok=r.status===200&&(kind==='xml'?/xml/i.test(type):/text\/html/i.test(type))
   if(kind==='html')ok=ok&&!/(?:^|[,\s])noindex(?:$|[,\s])/i.test(robots)&&/no-store/i.test(r.headers.get('cache-control')||'')
   await r.body?.cancel?.()
   out.push({name,status:r.status,result:ok?'PASS':'FAIL'})
  }catch{out.push({name,status:null,result:'FAIL'})}
 }
 return out
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const rows=await smokeSeoEdge({story:process.argv[2],character:process.argv[3]});console.table(rows);if(rows.some(r=>r.result!=='PASS'))process.exitCode=2}catch{console.error('Usage: node scripts/seo-discovery-edge-smoke.mjs <public-story-uuid> <public-character-uuid>');process.exitCode=2}
}

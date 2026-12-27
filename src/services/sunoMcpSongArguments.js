import { SunoAccountError, validateSunoToolCall } from './sunoMcpToolPolicy.js'
export function songArguments(tools, link) {
 const bad=()=>new SunoAccountError('SUNO_SONG_LINK_INVALID'); let u;
 if(typeof link!=='string'||link.length>2048)throw bad();
 try{u=new URL(link)}catch{throw bad()}
 if(u.protocol!=='https:'||!['suno.com','www.suno.com'].includes(u.hostname)||u.username||u.password||u.port)throw bad();
 const match=u.pathname.match(/^\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i);
 if(!match)throw bad();
 const schema=tools.find(t=>t.name==='audio-download')?.inputSchema;
 const props=schema?.properties||{};
 const candidates=Object.keys(props).filter(k=>props[k]?.type==='string'&&['songid','audioid','clipid','songurl','audiourl','clipurl'].includes(k.replace(/_/g,'').toLowerCase()));
 const unsupported=()=>new SunoAccountError('SUNO_SONG_SCHEMA_UNSUPPORTED',409);
 if(candidates.length!==1)throw unsupported();
 const key=candidates[0], args={[key]:key.toLowerCase().endsWith('url')?'https://suno.com/song/'+match[1]:match[1]};
 if((schema.required||[]).some(k=>k!==key))throw unsupported();
 return validateSunoToolCall(tools,'audio-download',args);
}

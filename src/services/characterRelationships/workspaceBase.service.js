import { supabase } from '../../config/supabase.js'
import { failure, page, uuid, revision } from './policy.js'
import { getStructure } from './structures.service.js'
import { relationshipRpc } from './rpc.js'
import { workspaceEnabled } from './workspacePolicy.js'
import { workspaceRpc, workspaceUnavailable } from './workspaceRpc.js'

const PAGE_SIZE=20
const failConflict=()=>failure('CR_REVISION_CONFLICT','Published structure changed. Reload the complete workspace.',409)
const isId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
const validInteger=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max
async function readEdges(id,ids){
  // Five source nodes can have at most 500 outgoing edges in total.
  const r=await supabase.from('character_relationship_connections').select('id,source_id,target_id,position,label')
    .eq('structure_id',id).in('source_id',ids).order('id').range(0,500)
  if(r.error||!Array.isArray(r.data)||r.data.length>500)throw workspaceUnavailable()
  return r.data
}
export function createWorkspaceBaseService({enabled=workspaceEnabled,structure=getStructure,
  members=(user,id,p)=>relationshipRpc('cr_members_v1',user,{p_structure_id:id,p_action:'list',p_page:p}),
  edges=readEdges,covers=(user,id)=>workspaceRpc('cr_workspace_cover_refs_v1',user,{p_mode:'owner',p_structure_ids:[id]})}={}){
  return async function base(user,rawId,query={}){
    if(!enabled())throw failure('CR_WORKSPACE_DISABLED','Workspace sync is not enabled.',503)
    const id=uuid(rawId),p=page(query.page,500)
    const before=(await structure(user,id)).structure
    if(!before||before.id!==id||!validInteger(before.revision,0,Number.MAX_SAFE_INTEGER)||!validInteger(before.member_count,0,10000)||!validInteger(before.member_limit,100,10000)||before.member_count>before.member_limit||typeof before.name!=='string'||!['private','public'].includes(before.visibility))throw workspaceUnavailable()
    const rev=revision(before.revision)
    const list=await members(user,id,p)
    if(list.revision!==rev||list.used!==before.member_count||list.limit!==before.member_limit)throw failConflict()
    const offset=(p-1)*PAGE_SIZE
    const expected=Math.min(PAGE_SIZE,Math.max(0,list.used-offset))
    if(!Array.isArray(list.items)||list.items.length!==expected||list.has_more!==(offset+expected<list.used))throw workspaceUnavailable()
    const seen=new Set(),items=list.items.map(row=>{
      if(!row||!isId(row.character_id)||seen.has(row.character_id)||typeof row.display_name!=='string'||!row.display_name.trim()||Array.from(row.display_name).length>200||!validInteger(row.level,0,9999)||typeof row.available!=='boolean')throw workspaceUnavailable()
      // Nullable for pre-existing members; old RPC responses may omit the field.
      const layout_order = row.layout_order === undefined ? null : row.layout_order
      if (layout_order !== null && !validInteger(layout_order,1,10000)) throw workspaceUnavailable()
      seen.add(row.character_id)
      // No raw media refs or signed URLs in the draft base.
      return {character_id:row.character_id,display_name:row.display_name,level:row.level,layout_order,available:row.available}
    })
    const connections=[],edgeIds=new Set(),pairs=new Set(),counts=new Map(),ids=[...seen]
    for(let i=0;i<ids.length;i+=5){
      const group=ids.slice(i,i+5),rows=await edges(id,group)
      if(!Array.isArray(rows)||rows.length>group.length*100)throw workspaceUnavailable()
      for(const row of rows){
        if(!row||!isId(row.id)||edgeIds.has(row.id)||!group.includes(row.source_id)||!isId(row.target_id)||row.source_id===row.target_id||!['same','below'].includes(row.position)||typeof row.label!=='string'||!row.label.trim()||Array.from(row.label).length>100)throw workspaceUnavailable()
        const pair=[row.source_id,row.target_id].sort().join(':')
        if(pairs.has(pair))throw workspaceUnavailable()
        pairs.add(pair);edgeIds.add(row.id);counts.set(row.source_id,(counts.get(row.source_id)||0)+1)
        if(counts.get(row.source_id)>100)throw workspaceUnavailable()
        connections.push({id:row.id,source_id:row.source_id,target_id:row.target_id,position:row.position,label:row.label})
      }
    }
    let cover_id=null
    if(p===1){
      const r=await covers(user,id)
      if(!Array.isArray(r.items)||r.items.length>1||(r.items.length&&(r.items[0].structure_id!==id||!isId(r.items[0].cover_id))))throw workspaceUnavailable()
      cover_id=r.items[0]?.cover_id??null
    }
    // Re-authorize and compare after the separate reads; client must also compare
    // revision/count/limit across every page and verify all endpoints on assembly.
    const after=(await structure(user,id)).structure
    if(!after||after.id!==id||after.revision!==rev||after.member_count!==before.member_count||after.member_limit!==before.member_limit)throw failConflict()
    return {ok:true,page:p,revision:rev,used:list.used,limit:list.limit,has_more:list.has_more,
      complete:p===1&&!list.has_more,items,connections,
      structure:{id,name:before.name,visibility:before.visibility,revision:rev,member_count:list.used,member_limit:list.limit,...(p===1?{cover_id}:{})}}
  }
}
export const workspaceBase=createWorkspaceBaseService()

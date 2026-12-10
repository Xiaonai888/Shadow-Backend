import { supabase } from '../../config/supabase.js'
import { createCoverUploadService } from './coverUploads.service.js'
import * as storage from './coverStorage.service.js'
import { workspaceEnabled, workspaceStructureIds } from './workspacePolicy.js'
import { workspaceRpc, workspaceUnavailable } from './workspaceRpc.js'
const safeId = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const enabled = () => workspaceEnabled() && storage.relationshipCoverEnabled() && process.env.AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED === 'true'
export const workspaceCoverUploads = createCoverUploadService({
  rpc:(name,args)=>supabase.rpc(name,args), storage, enabled,
})
// IDs are only selectors. SQL authorizes each live map and ready cover before signing.
// No cover key or client-supplied cover ID is passed directly to the signer.
export function createWorkspaceCoverProjection({call=workspaceRpc,sign=storage.signReadyCover,canSign=enabled}={}) {
  async function project(user,mode,ids) {
    const structureIds=workspaceStructureIds(ids)
    if (!structureIds.length) return {ok:true,items:[]}
    const r=await call('cr_workspace_cover_refs_v1',user,{p_mode:mode,p_structure_ids:structureIds})
    if (!Array.isArray(r.items)||r.items.length>structureIds.length) throw workspaceUnavailable()
    const seen=new Set(), rows=r.items.map(row=>{
      if (!row||!structureIds.includes(row.structure_id)||!safeId(row.cover_id)||seen.has(row.structure_id)) throw workspaceUnavailable()
      seen.add(row.structure_id);return {structure_id:row.structure_id,cover_id:row.cover_id}
    })
    const items=[]
    for(let i=0;i<rows.length;i+=4) {
      const chunk=await Promise.all(rows.slice(i,i+4).map(async row=>{
        let cover_media=null
        if(canSign()) {try{cover_media=await sign(row.cover_id)}catch{/* Optional cover must not block the structure. */}}
        return {structure_id:row.structure_id,...(mode==='owner'?{cover_id:row.cover_id}:{}),cover_media}
      }))
      items.push(...chunk)
    }
    return {ok:true,items}
  }
  // Route chooses mode; never accept a mode from the request body.
  return {owner:(user,ids)=>project(user,'owner',ids),reader:(user,ids)=>project(user,'reader',ids)}
}
export const workspaceCovers = createWorkspaceCoverProjection()

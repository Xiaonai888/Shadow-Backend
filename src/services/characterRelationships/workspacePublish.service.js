import { workspacePublishInput } from './workspacePolicy.js'
import { workspaceRpc, workspaceUnavailable } from './workspaceRpc.js'
export function createWorkspacePublishService(call = workspaceRpc) {
  return async function publish(user,id,body) {
    const input = workspacePublishInput(id,body)
    // One RPC/transaction: no calls to wallet, old routes, or partial CRUD from Node.
    const r = await call('cr_workspace_publish_v1',user,input)
    if (typeof r.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.id) || !Number.isSafeInteger(r.revision) || r.revision < 0 || (r.visibility !== undefined && r.visibility !== input.p_visibility)) throw workspaceUnavailable()
    // SQL replay omits visibility. The stored receipt verifies the requested value.
    return {ok:true,id:r.id,revision:r.revision,visibility:input.p_visibility,replayed:r.replayed===true}
  }
}
export const publishWorkspace = createWorkspacePublishService()

import { supabase } from '../../config/supabase.js'
import { failure, userId } from './policy.js'
import { workspaceEnabled } from './workspacePolicy.js'
const allowed = new Set(['cr_workspace_sync_v1','cr_workspace_publish_v1','cr_workspace_cover_refs_v1'])
const messages = {
  CR_LOGIN_REQUIRED:[401,'Please sign in.'], CR_AUTHOR_REQUIRED:[403,'An active author page is required.'],
  CR_ACCOUNT_CONFLICT:[409,'Account conflict. Contact support.'], CR_NOT_FOUND:[404,'Structure or member not found.'],
  CR_DRAFT_NOT_FOUND:[404,'Draft not found.'], CR_DRAFT_CONFLICT:[409,'Draft changed. Load the latest version before editing.'],
  CR_DRAFT_PUBLISHED:[409,'This draft was already saved. Refresh the workspace.'],
  CR_DRAFT_LIMIT:[409,'Draft limit reached. Save or discard an existing draft.'],
  CR_REVISION_CONFLICT:[409,'Published structure changed. Your draft was not applied.'],
  CR_REQUEST_CONFLICT:[409,'Request ID was already used.'], CR_QUOTA_FULL:[409,'No available slots.'],
  CR_SLOT_LIMIT:[409,'Maximum slot limit reached.'], CR_CHARACTER_UNAVAILABLE:[409,'Character is unavailable.'],
  CR_DUPLICATE_MEMBER:[409,'Character is already in this structure.'], CR_DUPLICATE_CONNECTION:[409,'Connection already exists.'],
  CR_LAYOUT_CONFLICT:[409,'Connection or move conflicts with the structure levels.'], CR_LEVEL_LIMIT:[409,'Maximum level reached.'],
  CR_CONNECTION_LIMIT:[409,'Connection limit reached.'], CR_COVER_NOT_FOUND:[404,'Cover is not available.'],
  CR_COVER_ALREADY_ATTACHED:[409,'Cover belongs to another structure.'], CR_INVALID_PAYLOAD:[400,'Invalid workspace data.'],
  CR_INVALID_ACTION:[400,'Invalid action.'], CR_INVALID_REQUEST:[400,'Invalid request.'],
  CR_INVALID_CONNECTION:[400,'Invalid connection.'], CR_ANCHOR_REQUIRED:[400,'Choose an existing member.'],
}
export const workspaceUnavailable = () => failure('CR_WORKSPACE_UNCONFIRMED','Workspace request could not be confirmed. Keep your local draft and retry the same request.',503)
export function createWorkspaceRpc({ rpc, enabled = workspaceEnabled }) {
  return async function call(name, user, args = {}) {
    if (!enabled()) throw failure('CR_WORKSPACE_DISABLED','Workspace sync is not enabled.',503)
    const owner = userId(user)
    if (!allowed.has(name)) throw workspaceUnavailable()
    let r
    try { r = await rpc(name, { ...args, p_user_id: owner }) } catch { throw workspaceUnavailable() }
    if (r?.error) {
      const code = r.error.message
      if (Object.hasOwn(messages, code)) throw failure(code, messages[code][1], messages[code][0])
      console.error('[character-workspace]', name, r.error.code || 'UNKNOWN')
      throw workspaceUnavailable()
    }
    if (r?.data?.ok !== true) throw workspaceUnavailable()
    return r.data
  }
}
export const workspaceRpc = createWorkspaceRpc({ rpc: (name, args) => supabase.rpc(name, args) })

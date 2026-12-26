import { supabase } from '../config/supabase.js'
import { characterUuid } from './authorCharacterValidation.service.js'
import { characterMediaGrant } from './authorCharacterPrivateMedia.service.js'
import { createTrashRuntime } from './authorCharacterTrashRuntime.service.js'

const runtime = createTrashRuntime({
  rpc: (name, args) => supabase.rpc(name, args),
  validateId: characterUuid,
  grant: characterMediaGrant
})

export const listCharacterTrash = runtime.list
export const moveCharacterToTrash = runtime.move
export const restoreCharacterFromTrash = runtime.restore
export const hideCharacterFromTrash = runtime.hide

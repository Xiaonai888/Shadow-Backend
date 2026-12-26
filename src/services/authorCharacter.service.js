import { supabase } from '../config/supabase.js'
import { characterError, characterInput, characterUuid } from './authorCharacterValidation.service.js'
import { characterRelatedStoryArgs } from './authorCharacterRelatedStory.service.js'
import { invalidateCharacterTop10 } from './authorCharacterDiscovery.service.js'
import { characterSeoConsentArgs } from './authorCharacterSeoConsentPolicy.service.js'
import { characterProfileRelationshipArgs, assertProfileRelationshipRead } from './authorCharacterProfileRelationships.service.js'

const errors = Object.freeze({
  CHARACTER_AUTHOR_REQUIRED: [403, 'An active author page is required.'],
  CHARACTER_ACCOUNT_CONFLICT: [409, 'Author account conflict. Contact support.'],
  CHARACTER_QUOTA_FULL: [409, 'No character slots available.'],
  CHARACTER_NOT_FOUND: [404, 'Character not found.'],
  CHARACTER_INVALID_MEDIA: [400, 'Image is not registered to this author or character.'],
  CHARACTER_INVALID_PAYLOAD: [400, 'Invalid character data.'],
  CHARACTER_INVALID_REQUEST_ID: [400, 'Invalid request ID.'],
  CHARACTER_INVALID_RELATED_STORY: [400, 'Select a published story from your own author page.'],
  CHARACTER_SEO_CONSENT_INVALID: [400, 'Only the selected public profile image can be published.'],
  CHARACTER_SEO_CONSENT_STALE: [409, 'Character changed. Reload before enabling image discovery.'],
  CHARACTER_SEO_PROFILE_NOT_READY: [409, 'This profile is not ready for public discovery. Keep it private or replace the photo.'],
  PROFILE_RELATIONSHIP_INVALID_PAYLOAD: [400, 'Invalid character relationship data.'],
  PROFILE_RELATIONSHIP_INVALID_TARGET: [400, 'Choose another active character from your own author page.'],
  PROFILE_RELATIONSHIP_LIMIT: [400, 'Maximum 1,000 outgoing relationships per character.'],
  PROFILE_RELATIONSHIP_DUPLICATE: [409, 'A relationship appears more than once.'],
  PROFILE_RELATIONSHIP_STALE: [409, 'Character changed. Reload it before changing relationships.'],
})

function characterStoryTitleArgs(body) {
  if (!body || !Object.hasOwn(body, 'story_title')) {
    return {
      p_story_title_set: false,
      p_story_title: null
    }
  }

  const value = body.story_title

  if (
    typeof value !== 'string' ||
    Array.from(value.trim()).length > 200
  ) {
    throw characterError(
      'CHARACTER_INVALID_PAYLOAD',
      'Invalid story title.'
    )
  }

  return {
    p_story_title_set: true,
    p_story_title: value.trim()
  }
}

async function invokeCharacterRpc(rpc, args) {
  const { data, error } = await supabase.rpc(rpc,args)
  if (error) {
    const known = Object.hasOwn(errors, error.message) ? errors[error.message] : null
    if (known) throw characterError(error.message, known[1], known[0])
    console.error('[author-character-rpc-failed]', {
  rpc,
  operation: args?.p_action || 'unknown',
  code: error.code || 'UNKNOWN',
  message: error.message || 'Unknown database error',
  details: error.details || null,
  hint: error.hint || null
})
    throw characterError('CHARACTER_SERVICE_ERROR', 'Character Registration is unavailable. Please retry.', 503)
  }
  if (data?.ok !== true) {
  console.error('[author-character-invalid-response]', {
    rpc,
    operation: args?.p_action || 'unknown',
    responseType: typeof data,
    hasData: data != null,
    ok: data?.ok === true
  })

  throw characterError(
    'CHARACTER_SERVICE_ERROR',
    'Invalid server response.',
    503
  )
}
  return data
}
async function action(userId, operation, args = {}) {
  if (!userId) throw characterError('LOGIN_REQUIRED', 'Please sign in.', 401)
  // Apply the additive profile relationships SQL first. One HTTP mutation maps
  // to one transactional RPC (v5 wraps v4); never retry on an uncertain outcome.
  const data=await invokeCharacterRpc('author_character_action_v5',{
    p_user_id:String(userId),p_action:operation,...args,
  })
  // Cross-instance reads also recheck eligibility in public_cards_v1.
  if(operation!=='list')invalidateCharacterTop10()
  return data
}
export async function readCharacterProfileRelationships(userId,id) {
  if(!userId)throw characterError('LOGIN_REQUIRED','Please sign in.',401)
  const characterId=characterUuid(id)
  const result=await invokeCharacterRpc('author_character_profile_relationships_read_v1',{
    p_user_id:String(userId),p_id:characterId,
  })
  return assertProfileRelationshipRead(result,characterId)
}
function bounded(value, fallback, max) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(max, n) : fallback
}
export const listCharacters = (userId, query = {}) => action(userId, 'list', {
  p_search: typeof query.search === 'string' ? query.search.trim().slice(0, 100) : '',
  p_page: bounded(query.page, 1, 100000), p_limit: bounded(query.limit, 20, 20),
})
export const createCharacter = (userId, body) => action(userId, 'create', {
  p_request_id: characterUuid(body?.request_id),
  p_payload: characterInput(body),
  ...characterRelatedStoryArgs(body),
  ...characterStoryTitleArgs(body),
  ...characterSeoConsentArgs(body,'create'),
  ...characterProfileRelationshipArgs(body,'create'),
})

export const updateCharacter = (userId, id, body) => action(userId, 'update', {
  p_id: characterUuid(id),
  p_payload: characterInput(body),
  ...characterRelatedStoryArgs(body),
  ...characterStoryTitleArgs(body),
  ...characterSeoConsentArgs(body,'update'),
  ...characterProfileRelationshipArgs(body,'update',id),
})
export const deleteCharacter = (userId, id) => action(userId, 'delete', { p_id: characterUuid(id) })
// Existing compatibility export; media-direct finalize uses the separate v2 media service.
export async function registerCharacterMedia({ authorId, url, objectKey, kind, bytes }) {
  if (!authorId || !objectKey || !['profile','gallery'].includes(kind) || !Number.isSafeInteger(bytes) || bytes < 16 || bytes > (kind === 'profile' ? 204800 : 512000)) throw characterError('CHARACTER_INVALID_MEDIA', 'Invalid verified character image.')
  const { error } = await supabase.from('author_character_media').insert({ author_id: String(authorId), url, object_key: objectKey, kind, bytes })
  if (error) throw error
  return true
}

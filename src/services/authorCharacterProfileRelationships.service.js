// Explicit replacement only: omitted data is a legacy compatibility no-op.
// SQL revalidates ownership, self-links, duplicate edges and the version under lock.
const LIMIT = Object.freeze({count:1000,name:200,type:100,description:1000})
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = value => typeof value === 'string' && uuid.test(value)
export const validProfileRelationshipTimestamp = value => typeof value === 'string' && value.length <= 40
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value))
const fail = (code,message,statusCode=400) => Object.assign(new Error(message),{code,statusCode})
const invalid = () => fail('PROFILE_RELATIONSHIP_INVALID_PAYLOAD','Invalid character relationship data.')
const duplicate = () => fail('PROFILE_RELATIONSHIP_DUPLICATE','A relationship appears more than once.')

function text(value,max,required) {
  if(typeof value!=='string') throw invalid()
  const trimmed=value.trim()
  if((required&&!trimmed)||Array.from(trimmed).length>max) throw invalid()
  return trimmed
}

export function normalizeCharacterProfileRelationships(value,sourceId=null) {
  if(!Array.isArray(value)) throw invalid()
  if(value.length>LIMIT.count) throw fail('PROFILE_RELATIONSHIP_LIMIT','Maximum 1,000 outgoing relationships per character.')
  const ids=new Set(), pairs=new Set()
  return value.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||!isUuid(row.id)) throw invalid()
    if(row.target_character_id!==null&&!isUuid(row.target_character_id)) throw invalid()
    const id=row.id.toLowerCase()
    const target_character_id=row.target_character_id===null?null:row.target_character_id.toLowerCase()
    if(target_character_id&&sourceId&&target_character_id===String(sourceId).toLowerCase()) throw fail('PROFILE_RELATIONSHIP_INVALID_TARGET','A character cannot link to itself.')
    const target_name=text(row.target_name,LIMIT.name,true)
    const relationship_type=text(row.relationship_type,LIMIT.type,true)
    const description=text(row.description??'',LIMIT.description,false)
    const reverse_type=row.reverse_type==null?null:text(row.reverse_type,LIMIT.type,true)
    if(reverse_type&&!target_character_id) throw fail('PROFILE_RELATIONSHIP_INVALID_TARGET','Choose a registered character for a reverse relationship.')
    const key=JSON.stringify([
      target_character_id?'id:'+target_character_id:'name:'+target_name.normalize('NFKC').toLowerCase(),
      relationship_type.normalize('NFKC').toLowerCase(),
    ])
    if(ids.has(id)||pairs.has(key)) throw duplicate()
    ids.add(id);pairs.add(key)
    return {id,target_character_id,target_name,relationship_type,description,reverse_type}
  })
}

export function characterProfileRelationshipArgs(body,operation,sourceId=null) {
  if(!body||!Object.hasOwn(body,'profile_relationships')) {
    if(body?.profile_relationships_changed===true) throw invalid()
    return {}
  }
  if(!['create','update'].includes(operation)) throw invalid()
  const rows=normalizeCharacterProfileRelationships(body.profile_relationships,sourceId)
  if(operation==='create') return {p_profile_relationships:rows}
  const timestamp=body.profile_relationships_expected_updated_at
  if(!validProfileRelationshipTimestamp(timestamp)) {
    throw fail('PROFILE_RELATIONSHIP_STALE','Reload the character before changing relationships.',409)
  }
  // Do not reconstruct the value using Date#toISOString (loses microseconds).
  return {p_profile_relationships:rows,p_profile_relationships_expected_updated_at:timestamp}
}

export function assertProfileRelationshipRead(result,id) {
  const invalidRead=()=>fail('CHARACTER_SERVICE_ERROR','Invalid character relationship response.',503)
  if(result?.ok!==true||!isUuid(result.character_id)||result.character_id.toLowerCase()!==String(id).toLowerCase()
    ||!validProfileRelationshipTimestamp(result.updated_at)||!Array.isArray(result.profile_relationships)
    ||!Array.isArray(result.incoming_relationships)||result.incoming_relationships.length>LIMIT.count
    ||!Number.isSafeInteger(result.incoming_count)||result.incoming_count<result.incoming_relationships.length) throw invalidRead()
  let rows
  try{rows=normalizeCharacterProfileRelationships(result.profile_relationships,id)}catch{throw invalidRead()}
  for(const incoming of result.incoming_relationships) {
    if(!incoming||!isUuid(incoming.id)||!isUuid(incoming.source_character_id)
      ||incoming.source_character_id.toLowerCase()===String(id).toLowerCase()
      ||typeof incoming.source_name!=='string'||!incoming.source_name.trim()
      ||Array.from(incoming.source_name).length>LIMIT.name||typeof incoming.relationship_type!=='string'
      ||!incoming.relationship_type.trim()||Array.from(incoming.relationship_type).length>LIMIT.type) throw invalidRead()
  }
  // Explicit fields only. Never forward unexpected columns from the database.
  return {
    ok:true,character_id:result.character_id,updated_at:result.updated_at,
    profile_relationships:rows,
    incoming_relationships:result.incoming_relationships.map(r=>({
      id:r.id,source_character_id:r.source_character_id,source_name:r.source_name,relationship_type:r.relationship_type,
    })),
    incoming_count:result.incoming_count,
  }
}

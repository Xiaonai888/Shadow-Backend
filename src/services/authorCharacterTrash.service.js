import { API_BASE_URL, getAuthToken } from '../config/api'
import { isActiveReaderSession } from '../utils/readerActiveAccount'
import { invalidateRegistrationCache } from './characterRegistrationCache.mjs'
import { validateTrashPage, trashAction } from './characterTrashModel.mjs'
async function request(path, { token, signal, body } = {}) {
  if (!token || token !== getAuthToken() || !isActiveReaderSession(token)) throw new Error('Author session changed.')
  const response = await fetch(`${API_BASE_URL}/api/author-characters/me${path}`, { signal, cache:'no-store', method:body?'POST':'GET', headers:{Authorization:`Bearer ${token}`, ...(body?{'Content-Type':'application/json'}:{})}, ...(body?{body:JSON.stringify(body)}:{}) })
  const data = await response.json().catch(()=>null)
  if (!response.ok || data?.ok !== true) throw Object.assign(new Error(data?.message || `Trash request failed (${response.status}).`),{code:data?.code,status:response.status})
  if (token !== getAuthToken() || !isActiveReaderSession(token)) throw new Error('Author session changed.')
  return data
}
export async function fetchCharacterTrash(page, options) { return validateTrashPage(await request(`/trash?page=${page}&limit=20`,options)) }
export async function mutateCharacterTrash(row, action, options) {
  const {path,body}=trashAction(row.id,action,row.deleted_at)
  const result=await request(path,{...options,body})
  invalidateRegistrationCache(options.token,['characters','structures','draft-details','image'])
  return result
}

import {readUpdateTodayContentSnapshot} from './updateTodayContentSnapshot.service.js'

// Snapshot reuse is opt-in and never bypasses current eligibility checks.
export function createUpdateTodaySnapshotLoader({loadPost,readSnapshot,validateCurrent,adaptPost}){
  if(![loadPost,readSnapshot,validateCurrent,adaptPost].every(f=>typeof f==='function'))throw new TypeError('SOCIAL_SNAPSHOT_LOADER_DEPENDENCIES')
  return async function load(input){
    const {job,items,platform}=input
    if(job?.post_kind!=='update'||!job.shared_source_queue_id||platform!=='facebook')return loadPost(input)
    if(!Array.isArray(items)||items.length!==1)return null
    const raw=await readSnapshot(job)
    if(raw==null)return loadPost(input)
    const identity={storyId:items[0].story_id,episodeId:items[0].episode_id,language:job.language}
    const content=readUpdateTodayContentSnapshot(raw,identity)
    // The validator must confirm current publication, visibility and preview rights.
    if(await validateCurrent({job,items,content})!==true)return null
    return adaptPost({platform,content})
  }
}

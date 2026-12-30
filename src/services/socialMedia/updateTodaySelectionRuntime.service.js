import {createUpdateTodaySnapshotStage,createUpdateTodaySnapshotBuilder} from './updateTodaySnapshotStage.service.js'
export function createUpdateTodaySelectionRuntime({selectionStore,snapshotStore,loadContent,enabled=()=>false,onError}){
 const staged=createUpdateTodaySnapshotStage({selectionStore,snapshotStore,buildContent:createUpdateTodaySnapshotBuilder(loadContent),onError})
 return {...selectionStore,stage:job=>enabled()&&job?.kind==='update'?staged.stage(job):selectionStore.stage(job)}
}

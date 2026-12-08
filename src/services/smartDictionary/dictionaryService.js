import { actor, uuid, revision, object, validateEntry, validateStoredEntry, enumValue, REVIEW_STATUSES, note, DictionaryError } from './dictionaryValidation.js';
import { buildReleaseArtifact, releaseReport } from './dictionaryRelease.js';

// This is an admin control-plane service, not an author scan endpoint.
// Routes must supply admin from authenticated server session (never request JSON).
export function createDictionaryService(repository){
  if(!repository?.state||!repository?.write)throw Error('Dictionary repository required');
  async function buildStaged(admin,expectedRevision){const stage=await repository.stage(actor(admin),revision(expectedRevision));return buildReleaseArtifact(stage);}
  return Object.freeze({
    state:()=>repository.state(),listEntries:(f)=>repository.listEntries(f),listReleases:(f)=>repository.listReleases(f),
    async create(admin,input){const x=object(input);return repository.write({action:'create',admin:actor(admin),expectedRevision:revision(x.expectedRevision),entry:validateEntry(x),origin:'manual'});},
    // Called by a trusted server-side Gemini/import service only; never expose origin as a client option.
    async createGeneratedDraft(admin,input,origin){enumValue(origin,['gemini','import'],'generated origin');const x=object(input);return repository.write({action:'create',admin:actor(admin),expectedRevision:revision(x.expectedRevision),entry:validateEntry(x),origin});},
    async edit(admin,id,input){const x=object(input);return repository.write({action:'edit',admin:actor(admin),id:uuid(id),expectedRevision:revision(x.expectedRevision),entry:validateEntry(x)});},
    async review(admin,id,input){const x=object(input),status=enumValue(x.reviewStatus,REVIEW_STATUSES,'review status');const adminId=actor(admin),entryId=uuid(id),expected=revision(x.expectedRevision);if(status==='approved')validateStoredEntry(await repository.entry(entryId));return repository.write({action:'review',admin:adminId,id:entryId,expectedRevision:expected,reviewStatus:status,reviewNote:note(x.note)});},
    async remove(admin,id,input){const x=object(input);return repository.write({action:'delete',admin:actor(admin),id:uuid(id),expectedRevision:revision(x.expectedRevision)});},
    async stage(admin,input){return releaseReport(await buildStaged(admin,object(input).expectedRevision));},
    async inspectRelease(id){const row=await repository.release(uuid(id));return releaseReport(buildReleaseArtifact({releaseId:row.id,draftRevision:row.draft_revision,payload:row.payload}));},
    // Static publisher uses only the stored immutable release, not client-supplied bytes.
    async getArtifact(id){const row=await repository.release(uuid(id));if(!row)throw new DictionaryError('Release not found',404);return buildReleaseArtifact({releaseId:row.id,draftRevision:row.draft_revision,payload:row.payload});}
  });
}

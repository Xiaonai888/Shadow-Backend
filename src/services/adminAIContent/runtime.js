import {createRecoveryStore} from './recoveryStore.js';
import {createMasterControl} from './masterControl.js';
import {createPublishHistory} from './publishHistory.js';
import {createFacebookCredentials} from './facebookCredentials.js';
import {createFacebookTextPublisher} from './facebookTextPublisher.js';
import {createPublishWorker} from './publishWorker.js';
import {createPublishStore} from './publishStore.js';
import {createAutoGenerationWorker} from './autoGenerationWorker.js';
import {createAutoGenerationStore} from './autoGenerationStore.js';
import {createDestinationStore} from './destinationStore.js';
import {createReservationWorker} from './reservationWorker.js';
import {createReservationScopeLoader} from './reservationScopeStore.js';
import {createContentClaimStore} from './claimStore.js';
import {createSettingsStore} from './settingsStore.js';
import {createCategoryStore} from './categoryStore.js';
import {createLibraryStore} from './libraryStore.js';
import {createMutationStore} from './mutationStore.js';
import {createContentApi} from './apiService.js';
import {createGenerationBudget} from './budgetStore.js';
import {createGenerationService} from './generationService.js';
import {createMediaStore} from './mediaStore.js';
import {createMediaService} from './mediaService.js';
import {createUploadProofVerifier} from './uploadProofVerifier.js';
import {createRetentionStore} from './retentionStore.js';
import {createRetentionService} from './retentionService.js';
import {LibraryError} from './database.js';
export function createContentRuntime({db,env=process.env,fetchImpl=globalThis.fetch,headObject,proofSecret,decryptToken}={}){
 if(typeof db?.from!=='function'||typeof db?.rpc!=='function')throw new TypeError('AIC_DATABASE_REQUIRED');
 // A requested publisher may not silently start without its existing Meta vault and Graph settings.
 if(env.ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED==='true'&&typeof decryptToken==='function'
    &&(!/^[a-f0-9]{64}$/i.test(env.SOCIAL_MEDIA_TOKEN_KEY||'')
       || !/^v\d{1,2}\.\d$/.test(env.SOCIAL_META_GRAPH_VERSION||'')))
   throw new TypeError('AIC_PUBLISH_CONFIG_NOT_READY');
 const categories=createCategoryStore(db),library=createLibraryStore(db,categories),mutations=createMutationStore(db);
 const master=createMasterControl(db);
 const automationAllowed=async()=>env.ADMIN_AI_CONTENT_ENABLED==='true' && await master.allow();
 const destinations=createDestinationStore(db);
 const reservation=createReservationWorker({loadScopes:createReservationScopeLoader(db),claim:{reserve:async(...args)=>(await automationAllowed()) ? createContentClaimStore(db).reserve(...args):false},resolveDestination:destinations.resolve,env});
 const settings=createSettingsStore(db,categories);
 const api=createContentApi({categories,library,mutations});
 const generate=createGenerationService({categories,library,budget:createGenerationBudget({db,env}),env,fetchImpl});
 const autoGeneration=createAutoGenerationWorker({...createAutoGenerationStore(db),generate:async(...args)=>{if(!await automationAllowed())throw new LibraryError('AIC_MASTER_DISABLED');return generate(...args)},env});
 const media=headObject&&proofSecret?createMediaService({store:createMediaStore(db),verifyUpload:createUploadProofVerifier({secret:proofSecret,headObject}),env}):null;
 const retention=createRetentionService({store:createRetentionStore(db),env});
 const mayPublish=async()=>env.ADMIN_AI_CONTENT_ENABLED==='true'&&env.ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED==='true'&&await master.allow();
 const publish=typeof decryptToken==='function'&&/^v\d{1,2}\.\d$/.test(env.SOCIAL_META_GRAPH_VERSION||'')?createPublishWorker({store:createPublishStore(db),publish:createFacebookTextPublisher({resolveCredentials:createFacebookCredentials({db,decryptToken}),graphVersion:env.SOCIAL_META_GRAPH_VERSION,fetchImpl,canPublish:mayPublish}),env}):null;
 const recovery=createRecoveryStore(db),history=createPublishHistory(db);
 const enabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true';
 const guard=fn=>async(...args)=>{if(!enabled())throw new LibraryError('AIC_DISABLED');return fn(...args)};
 return Object.freeze({service:Object.freeze({...Object.fromEntries(Object.entries(api).map(([k,v])=>[k,guard(v)])),listDestinations:guard(async(l,c)=>{await categories.requireActive(c);return {items:await destinations.list(l,c)}}),getDestination:guard(async(l,c)=>{await categories.requireActive(c);return {item:await destinations.get(l,c)}}),saveDestination:guard(async(l,c,input)=>{await categories.requireActive(c);return {item:await destinations.save(l,c,input)}}),publishHistory:guard(history),getMaster:guard(master.read),saveMaster:guard(master.save),reconcilePublish:guard(recovery.reconcile),saveAutomation:guard(settings.automation),getSettings:guard(settings.get),saveSettings:guard(settings.save),generate:guard(generate),replaceMedia:guard(async(...args)=>{if(!media)throw new LibraryError('AIC_MEDIA_UNAVAILABLE');return media.replace(...args)})}),publishTick:async()=>{if(!enabled()||!publish||env.ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED!=='true'||!await automationAllowed())return {skipped:true};await recovery.recover();return publish.tick()},autoGenerationTick:async()=>await automationAllowed()?autoGeneration.tick():{skipped:true},reservationTick:async()=>await automationAllowed()?reservation.tick():{skipped:true},tick:async()=>enabled()?retention.tick():{skipped:true,archived:0}});
}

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
export function createContentRuntime({db,env=process.env,fetchImpl=globalThis.fetch,headObject,proofSecret}={}){
 if(typeof db?.from!=='function'||typeof db?.rpc!=='function')throw new TypeError('AIC_DATABASE_REQUIRED');
 const categories=createCategoryStore(db),library=createLibraryStore(db,categories),mutations=createMutationStore(db);
 const settings=createSettingsStore(db,categories);
 const api=createContentApi({categories,library,mutations});
 const generate=createGenerationService({categories,library,budget:createGenerationBudget({db,env}),env,fetchImpl});
 const media=headObject&&proofSecret?createMediaService({store:createMediaStore(db),verifyUpload:createUploadProofVerifier({secret:proofSecret,headObject}),env}):null;
 const retention=createRetentionService({store:createRetentionStore(db),env});
 const enabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true';
 const guard=fn=>async(...args)=>{if(!enabled())throw new LibraryError('AIC_DISABLED');return fn(...args)};
 return Object.freeze({service:Object.freeze({...Object.fromEntries(Object.entries(api).map(([k,v])=>[k,guard(v)])),getSettings:guard(settings.get),saveSettings:guard(settings.save),generate:guard(generate),replaceMedia:guard(async(...args)=>{if(!media)throw new LibraryError('AIC_MEDIA_UNAVAILABLE');return media.replace(...args)})}),tick:async()=>enabled()?retention.tick():{skipped:true,archived:0}});
}

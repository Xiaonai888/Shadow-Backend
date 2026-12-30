import {uuid,LibraryError} from './database.js';
import {mediaInput,verifiedMedia} from './mediaPolicy.js';
// verifyUpload must authenticate a finalized direct upload, check R2 object metadata
// and bind its signed proof to actor and content. Never accept a client URL/key.
export function createMediaService({store,verifyUpload,env=process.env}={}){
 if(typeof store?.attach!=='function'||typeof verifyUpload!=='function')throw new TypeError('AIC_MEDIA_DEPENDENCIES');
 return Object.freeze({async replace(actorId,input){
 if(env.ADMIN_AI_CONTENT_MEDIA_ENABLED!=='true')throw new LibraryError('AIC_MEDIA_DISABLED',503);
 const actor=uuid(actorId),{id,revision,proof}=mediaInput(input);
 const media=verifiedMedia(await verifyUpload({actorId:actor,contentId:id,proof}),actor,id);
 return {item:await store.attach({actor,id,revision,media})};
 }});
}

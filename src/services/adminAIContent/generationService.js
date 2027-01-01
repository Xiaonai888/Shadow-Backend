import {uuid,LibraryError} from './database.js';
import {generationConfig,requireBudget} from './generationPolicy.js';
import {generationPrompt} from './generationPrompt.js';
import {generateText} from './generationProvider.js';
import {validateLibraryInput} from './validation.js';
export function createGenerationService({categories,library,budget,env=process.env,fetchImpl=globalThis.fetch}){
 requireBudget(budget);if(typeof categories?.list!=='function'||typeof library?.create!=='function')throw new TypeError('AIC_GENERATION_DEPENDENCIES');
 let busy=false;
 return async function generate(actorId,input){
 const actor=uuid(actorId);if(!input||Object.keys(input).some(k=>!['requestId','language','categoryId'].includes(k)))throw new LibraryError('AIC_INVALID_INPUT',400);
 const requestId=uuid(input.requestId),config=generationConfig(env);if(busy)throw new LibraryError('AIC_GENERATION_BUSY',429);busy=true;
 let reserved=false,usage=null,outcome='error';
 try{const rows=await categories.list();const category=rows.find(c=>c.id===input.categoryId&&c.active===true);const prompt=generationPrompt(input.language,category);
 const reservation=await budget.reserve({actor,requestId,language:input.language,categoryId:category.id,model:config.model,maxOutputTokens:config.maxOutputTokens});if(reservation?.allowed!==true)throw new LibraryError('AIC_BUDGET_DENIED',429);reserved=true;
 const result=await generateText(config,prompt,fetchImpl);usage=result.usage;
 const validated=validateLibraryInput({...result.data,language:input.language,categoryId:category.id,source:'AI'});const {status,...content}=validated;
 const item=await library.create(content,requestId);outcome='ok';return {item};
 }finally{try{if(reserved)await budget.finish({requestId,outcome,usage});}finally{busy=false;}}
 };
}

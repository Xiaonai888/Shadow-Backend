import {createCategoryCache} from './categoryCache.js';
import {LibraryError,uuid} from './database.js';
export function createContentApi({categories,library,mutations}){
 const cache=createCategoryCache(()=>categories.list());
 const object=v=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new LibraryError('AIC_INVALID_INPUT',400);return v};
 return Object.freeze({categories:async()=>({items:await cache.list()}),async createCategory(body){const item=await categories.create(object(body));cache.invalidate();return {item}},async updateCategory(id,body){const {expectedUpdatedAt,...patch}=object(body);const item=await categories.update(id,patch,expectedUpdatedAt);cache.invalidate();return {item}},list:q=>library.list(q),async get(id){return {item:await library.get(id)}},async create(body){const {requestId,...input}=object(body);if(Object.hasOwn(input,'source'))throw new LibraryError('AIC_INVALID_INPUT',400);return {item:await library.create({...input,source:'MANUAL'},uuid(requestId))}},async edit(body){return {item:await mutations.edit(object(body))}},async archive(body){return {item:await mutations.archive(object(body))}}});
}

import {createDemoDatabasePolicyReader} from './demoDatabasePolicyReader.mjs';
import {assembleDemoAsyncPolicyRuntime} from './demoAsyncPolicyRuntime.mjs';
export function assembleDemoDatabasePolicyRuntime(options={}){
 return assembleDemoAsyncPolicyRuntime({...options,readPolicy:createDemoDatabasePolicyReader(options)});
}

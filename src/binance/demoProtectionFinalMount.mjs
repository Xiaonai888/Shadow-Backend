import {createProtectionFinalHost} from './demoProtectionFinalHost.mjs';
import {wireDemoProtectionServer} from './demoProtectionServerWiring.mjs';
// Call only from existing authenticated owner router bootstrap.
export function prepareProtectionFinalMount(options){
 return createProtectionFinalHost({wire:wireDemoProtectionServer,options});
}

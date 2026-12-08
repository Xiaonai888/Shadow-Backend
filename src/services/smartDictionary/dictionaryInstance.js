import { supabase } from '../../config/supabase.js';
import { createDictionaryRepository } from './dictionaryRepository.js';
import { createDictionaryService } from './dictionaryService.js';
import { createConfiguredDictionaryStore } from './dictionaryStaticStore.js';
import { createDictionaryPublisher } from './dictionaryPublisher.js';
import { createDictionaryGemini } from './dictionaryGemini.js';
import { createDictionaryAdminHandlers } from './dictionaryAdminHandlers.js';

// Only the authenticated Admin router consumes this instance. R2 and Gemini
// initialize lazily; the existing backend can start with these features disabled.
const repository = createDictionaryRepository(supabase);
const service = createDictionaryService(repository);
const store = createConfiguredDictionaryStore();
const publisher = createDictionaryPublisher({ repository, service, store });
const gemini = createDictionaryGemini({ service });
export const dictionaryAdminHandlers = createDictionaryAdminHandlers({ service, publisher, gemini });

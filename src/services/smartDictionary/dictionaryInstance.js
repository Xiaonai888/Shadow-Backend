import { supabase } from '../../config/supabase.js';

import { createDictionaryRepository }
  from './dictionaryRepository.js';

import { createDictionaryService }
  from './dictionaryService.js';

import { createDictionaryPublisher }
  from './dictionaryPublisher.js';

import { createDictionaryGemini }
  from './dictionaryGemini.js';

import { createDictionaryAdminHandlers }
  from './dictionaryAdminHandlers.js';

// Supabase-only dictionary publication.

const repository = createDictionaryRepository(supabase);

const service = createDictionaryService(repository);

const publisher = createDictionaryPublisher({
  repository,
  service
});

const gemini = createDictionaryGemini({
  service
});

export const dictionaryAdminHandlers =
  createDictionaryAdminHandlers({
    service,
    publisher,
    gemini
  });

import { createLearningRpc } from './learningRpc.mjs';
import { createDailyLearningHandler, createGeminiLearning } from './dailyLearning.mjs';
// Deploy separately from the normal Shadow web/backend. Disabled until explicitly enabled.
// The scheduler must supply a private x-shadow-learning-secret header from Vault.
const env = (name: string) => Deno.env.get(name) ?? '';
Deno.serve(createDailyLearningHandler({
  enabled: env('SHADOW_DICTIONARY_DAILY_ENABLED') === 'true',
  secret: env('SHADOW_DICTIONARY_DAILY_SECRET'),
  createDependencies: () => {
    // Validate ALL configuration before claiming a daily budget.
    const rpc = createLearningRpc({url: env('SUPABASE_URL'), key: env('SUPABASE_SERVICE_ROLE_KEY')});
    const learn = createGeminiLearning({apiKey: env('SHADOW_DICTIONARY_GEMINI_API_KEY'),model: env('SHADOW_DICTIONARY_GEMINI_MODEL')});
    return {rpc,learn};
  },
}));

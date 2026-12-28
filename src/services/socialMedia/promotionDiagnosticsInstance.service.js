import {supabase} from '../../config/supabase.js';
import {createPromotionDiagnosticsAssembly} from './promotionDiagnosticsAssembly.service.js';
export const promotionDiagnostics=createPromotionDiagnosticsAssembly({db:supabase,onError:code=>console.error('UPDATE_TODAY_DIAGNOSTICS',code)});

import {LibraryError} from './database.js';
import {AIContentValidationError} from './validation.js';
export const permitted=admin=>admin?.has_all_permissions===true&&typeof admin.admin_id==='string'&&admin.admin_id.length>0;
export function publicError(e){if((e instanceof LibraryError||e instanceof AIContentValidationError)&&/^AIC_[A-Z0-9_]+$/.test(e.code)&&[400,403,404,409,413,429,503].includes(e.status))return {status:e.status,code:e.code};return {status:503,code:'AIC_UNAVAILABLE'}}

export class LibraryError extends Error { constructor(code,status=503){super(code);this.code=code;this.status=status} }
export async function execute(query){
 let result; try { if(typeof query.abortSignal==='function') query=query.abortSignal(AbortSignal.timeout(8000)); result=await query; } catch {throw new LibraryError('AIC_DATABASE_UNAVAILABLE')}
 if(!result || result.error){const code=result?.error?.code; if(code==='23505')throw new LibraryError('AIC_CONFLICT',409); if(code==='23503')throw new LibraryError('AIC_CATEGORY_CONFLICT',409); throw new LibraryError('AIC_DATABASE_UNAVAILABLE')}
 return result.data;
}
export const uuid=v=>{if(typeof v!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw new LibraryError('AIC_INVALID_ID',400);return v.toLowerCase()};
export function requireRow(row){if(!row)throw new LibraryError('AIC_NOT_FOUND_OR_STALE',409);return row}

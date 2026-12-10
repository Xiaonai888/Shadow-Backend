// Must match the dedicated Supabase learning-submit verifier.
export const TOKEN_ISSUER='shadow-backend';
export const TOKEN_AUDIENCE='shadow-dictionary-learning';
export const TOKEN_SCOPE='dictionary:submit';
export const TOKEN_TTL_SECONDS=600;
export function validLearningSubject(value){
  return typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/u.test(value);
}
export function learningTokenConfig(env=process.env){
  const secret=env.SHADOW_DICTIONARY_LEARNING_SIGNING_SECRET;
  const enabled=env.SHADOW_DICTIONARY_LEARNING_UPLOAD_ENABLED==='true'&&
    typeof secret==='string'&&Buffer.byteLength(secret,'utf8')>=32&&
    secret!==env.JWT_SECRET&&secret!==env.SHADOW_DICTIONARY_LEARNING_SCOPE_SECRET;
  return {enabled,secret:enabled?secret:null};
}

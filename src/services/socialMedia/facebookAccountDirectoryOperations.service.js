import {SocialOAuthError} from './socialOAuthState.service.js'

export function createFacebookAccountDirectoryOperations(directory){
  if(typeof directory?.list!=='function'||typeof directory?.pages!=='function')throw new TypeError('SOCIAL_FACEBOOK_ACCOUNT_DIRECTORY_REQUIRED')
  function requireOwner(req){
    if(req?.admin?.has_all_permissions!==true)throw new SocialOAuthError('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
  }
  return Object.freeze({
    async list(req){
      requireOwner(req)
      return directory.list(req.query?.page)
    },
    async pages(req){
      requireOwner(req)
      return directory.pages(req.params?.id,req.query?.page)
    }
  })
}

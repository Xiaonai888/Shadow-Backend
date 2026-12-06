import { createSeoCatalogSource } from './seoCatalogSource.service.js'
import { createSeoPublisher } from './seoPublisher.service.js'
import { createSeoPublisherR2 } from './seoPublisherR2.service.js'

// Do not start a scheduler or perform network requests on import. Use a private
// bucket with no r2.dev/public domain. It may be a dedicated private SEO bucket.
// Never substitute the existing public media bucket or public media credentials.
let runtime
export async function getSeoPublisherRuntime(env=process.env) {
  if (env.SHADOW_STORY_SEO_PUBLISHER_ENABLED!=='true') return null
  if (runtime) return runtime
  const bucket=env.STORY_SEO_R2_BUCKET_NAME,account=env.R2_ACCOUNT_ID
  const accessKeyId=env.STORY_SEO_R2_ACCESS_KEY_ID,secretAccessKey=env.STORY_SEO_R2_SECRET_ACCESS_KEY
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket||'')||bucket===env.R2_BUCKET_NAME||!/^[a-f0-9]{32}$/i.test(account||'')||!accessKeyId||!secretAccessKey||!env.SEO_SITE_ORIGIN) throw Error('SEO_PRIVATE_R2_CONFIGURATION_REQUIRED')
  const [{S3Client,GetObjectCommand,PutObjectCommand},{supabase}]=await Promise.all([import('@aws-sdk/client-s3'),import('../../config/supabase.js')])
  // Recheck after imports: only one runtime per process.
  if(runtime)return runtime
  const client=new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:1})
  const store=createSeoPublisherR2({client,GetObjectCommand,PutObjectCommand,bucket})
  runtime=createSeoPublisher({source:createSeoCatalogSource(supabase),store,origin:env.SEO_SITE_ORIGIN})
  return runtime
}

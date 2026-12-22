import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { assertDiskBackedUploadFile } from './mediaStoragePolicy.service.js'
import { supabase } from '../config/supabase.js'
import { assertUnreferencedPrivatePdfKey } from './authorStorePdfProtectionStorageGuard.service.js'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

let privateR2Client = null

function getPrivateR2Client() {
  if (privateR2Client) return privateR2Client

  const accountId = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(
    process.env.R2_PRIVATE_ACCESS_KEY_ID ||
      process.env.R2_ACCESS_KEY_ID ||
      ''
  ).trim()
  const secretAccessKey = String(
    process.env.R2_PRIVATE_SECRET_ACCESS_KEY ||
      process.env.R2_SECRET_ACCESS_KEY ||
      ''
  ).trim()

  const missing = []
  if (!accountId) missing.push('R2_ACCOUNT_ID')
  if (!accessKeyId) missing.push('R2 access key ID credential')
  if (!secretAccessKey) missing.push('R2 secret access key credential')
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`)

  privateR2Client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  })

  return privateR2Client
}

function getPrivatePdfBucketName() {
  const bucketName = String(process.env.R2_PRIVATE_BUCKET_NAME || '').trim()

  if (!bucketName) {
    throw new Error('Missing environment variable: R2_PRIVATE_BUCKET_NAME')
  }

  return bucketName
}

function safeFileName(value) {
  const original = String(value || 'document.pdf').trim()
  const withoutPath = original.split(/[\\/]/).pop() || 'document.pdf'
  const cleaned = withoutPath
    .replace(/[^a-zA-Z0-9._ -]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 120)

  return cleaned.toLowerCase().endsWith('.pdf')
    ? cleaned
    : `${cleaned || 'document'}.pdf`
}

function createPrivatePdfKey(authorPageId, originalName) {
  const authorId = String(authorPageId || '').trim()

  if (!authorId) {
    throw new Error('Author Page ID is required')
  }

  const timestamp = Date.now()
  const random = Math.random().toString(36).slice(2, 12)
  const fileName = safeFileName(originalName)

  return `author-private-pdfs/${authorId}/${timestamp}-${random}-${fileName}`
}

export async function uploadPrivatePdfToR2({
  authorPageId,
  file,
}) {
  assertDiskBackedUploadFile(file, {
    field: 'private_pdf_upload',
    allowEmpty: false,
  })

  const inputPath = String(file.path || '').trim()
  const tempDir = path.resolve(os.tmpdir())
  const fileName = path.basename(inputPath)
  const candidatePath = path.join(tempDir, fileName)

  if (
    !path.isAbsolute(inputPath) ||
    inputPath !== candidatePath ||
    !/^[a-f0-9]{32}$/i.test(fileName)
  ) {
    const error = new Error('Invalid private PDF upload path')
    error.statusCode = 400
    error.code = 'INVALID_PRIVATE_PDF_UPLOAD_PATH'
    throw error
  }

  const realTempDir = await realpath(tempDir)
  const realFilePath = await realpath(candidatePath)
  const fileStat = await lstat(candidatePath)

  if (
    path.dirname(realFilePath) !== realTempDir ||
    path.basename(realFilePath) !== fileName ||
    !fileStat.isFile() ||
    fileStat.isSymbolicLink() ||
    fileStat.size < 1 ||
    fileStat.size > 50 * 1024 * 1024
  ) {
    const error = new Error('Invalid private PDF upload file')
    error.statusCode = 400
    error.code = 'INVALID_PRIVATE_PDF_UPLOAD_FILE'
    throw error
  }

  const storageKey = createPrivatePdfKey(
    authorPageId,
    file.originalname
  )
  const fileSize = fileStat.size

  await getPrivateR2Client().send(
    new PutObjectCommand({
      Bucket: getPrivatePdfBucketName(),
      Key: storageKey,
      Body: createReadStream(realFilePath),
      ContentLength: fileSize,
      ContentType: 'application/pdf',
      ContentDisposition: 'inline',
      CacheControl: 'private, no-store, no-cache, must-revalidate',
      Metadata: {
        author_page_id: String(authorPageId),
        original_file_name: safeFileName(file.originalname),
      },
    })
  )

  return {
    storageKey,
    fileName: safeFileName(file.originalname),
    mimeType: 'application/pdf',
    fileSize,
  }
}


export async function deletePrivatePdfFromR2(storageKey) {
  const key = String(storageKey || '').trim()

  if (!key) return

  await assertUnreferencedPrivatePdfKey(supabase, key)

  await getPrivateR2Client().send(
    new DeleteObjectCommand({
      Bucket: getPrivatePdfBucketName(),
      Key: key,
    })
  )
}

export async function getPrivatePdfFromR2(storageKey) {
  const key = String(storageKey || '').trim()
  if (!key) throw new Error('Private PDF storage key is required')
  return getPrivateR2Client().send(new GetObjectCommand({
    Bucket: getPrivatePdfBucketName(),
    Key: key,
  }))
}

export async function signPrivatePdfDownloadUrl(
  storageKey,
  { expiresIn, signingDate }
) {
  return getSignedUrl(
    getPrivateR2Client(),
    new GetObjectCommand({
      Bucket: getPrivatePdfBucketName(),
      Key: storageKey,
    }),
    { expiresIn, signingDate }
  )
}

export async function headPrivatePdfFromR2(storageKey) {
  const key = String(storageKey || '').trim()

  if (!key) {
    throw new Error('Private PDF storage key is required')
  }

  return getPrivateR2Client().send(
    new HeadObjectCommand({
      Bucket: getPrivatePdfBucketName(),
      Key: key,
    })
  )
}

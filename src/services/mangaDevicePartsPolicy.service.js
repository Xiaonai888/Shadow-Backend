export const MANGA_DEVICE_PARTS_LIMITS = Object.freeze({
  maxSourceWidth: 8000,
  maxSourceHeight: 30000,
  maxSourcePixels: 120_000_000,
  maxDevicePixels: 24_000_000,
  maxOutputWidth: 1440,
  maxOutputHeight: 30000,
  maxParts: 40,
  maxPartHeight: 3000,
  maxPartBytes: 2 * 1024 * 1024,
  maxTotalBytes: 24 * 1024 * 1024,
  overlapPixels: 2,
  maxSessionSeconds: 30 * 60,
  signedUrlSeconds: 20 * 60,
})

export function mangaDevicePartsError(statusCode, code, message, stage = 'device_parts') {
  const error = new Error(message)
  error.statusCode = statusCode
  error.code = code
  error.stage = stage
  return error
}

const MANGA_OUTPUT_EXTENSIONS = Object.freeze({
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
})

// Old clients and existing sessions omitted MIME; preserve their WebP contract.
export function normalizeMangaDeviceMimeType(value = 'image/webp') {
  const mime = String(value).trim().toLowerCase()
  if (!Object.hasOwn(MANGA_OUTPUT_EXTENSIONS, mime)) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_MIME_UNSUPPORTED', 'Unsupported Manga output format', 'validate')
  }
  return mime
}

export function mangaDeviceExtension(mimeType) {
  return MANGA_OUTPUT_EXTENSIONS[normalizeMangaDeviceMimeType(mimeType)]
}

// Inspect bounded headers only; do not decode or recompress on the server.
export function mangaNonWebpDimensions(bytes, mimeType) {
  if (!Buffer.isBuffer(bytes)) return null
  if (mimeType === 'image/png') {
    if (bytes.length < 33 ||
        !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return null
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
    const depth = bytes[24], color = bytes[25]
    const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
    if (!width || !height || !depths[color]?.includes(depth) ||
        bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1) return null
    return { width, height }
  }
  if (mimeType !== 'image/jpeg' || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return null
    while (offset < bytes.length && bytes[offset] === 0xff) offset++
    if (offset >= bytes.length) return null
    const marker = bytes[offset++]
    if (marker === 0xd9 || marker === 0xda || marker === 0x00 || marker === 0xd8 ||
        (marker >= 0xd0 && marker <= 0xd7)) return null
    if (marker === 0x01) continue
    if (offset + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return null
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (length < 11 || bytes[offset + 2] !== 8) return null
      const height = bytes.readUInt16BE(offset + 3), width = bytes.readUInt16BE(offset + 5)
      const components = bytes[offset + 7]
      if (!width || !height || ![1, 3].includes(components) || length !== 8 + 3 * components) return null
      return { width, height }
    }
    offset += length
  }
  return null
}

function integer(value, label, min, max) {
  if (value === null || value === undefined || value === '') {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_MANIFEST_INVALID', `${label} is required`, 'validate')
  }
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_MANIFEST_INVALID', `${label} is out of range`, 'validate')
  }
  return number
}

export function validateMangaDevicePartsManifest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_MANIFEST_INVALID', 'Manga part manifest is required', 'validate')
  }

  const limits = MANGA_DEVICE_PARTS_LIMITS
  const mimeType = normalizeMangaDeviceMimeType(input.mimeType)
  const sourceWidth = integer(input.sourceWidth, 'sourceWidth', 1, limits.maxSourceWidth)
  const sourceHeight = integer(input.sourceHeight, 'sourceHeight', 1, limits.maxSourceHeight)
  const sourcePixels = sourceWidth * sourceHeight

  if (sourcePixels > limits.maxSourcePixels) {
    throw mangaDevicePartsError(
      422,
      'MANGA_DEVICE_SOURCE_TOO_LARGE',
      'Source Manga dimensions exceed limits',
      'validate'
    )
  }

  if (sourcePixels > limits.maxDevicePixels) {
    throw mangaDevicePartsError(
      422,
      'MANGA_DEVICE_SOURCE_TOO_LARGE',
      'This Manga image must use the existing server worker',
      'validate'
    )
  }

  const width = integer(input.width, 'width', 1, Math.min(sourceWidth, limits.maxOutputWidth))
  const height = integer(input.height, 'height', 1, limits.maxOutputHeight)
  const expectedHeight = Math.max(1, Math.round(sourceHeight * width / sourceWidth))
  if (height !== expectedHeight) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_ASPECT_INVALID', 'Manga output dimensions do not match source aspect ratio', 'validate')
  }

  const rawParts = input.parts
  if (!Array.isArray(rawParts) || !rawParts.length || rawParts.length > limits.maxParts) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_COUNT_INVALID', 'Manga part count exceeds limits', 'validate')
  }

  let totalBytes = 0
  let previousEnd = 0
  const parts = rawParts.map((part, index) => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_INVALID', 'Manga part must be an object', 'validate')
    }
    if (part.mimeType !== undefined && normalizeMangaDeviceMimeType(part.mimeType) !== mimeType) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_MIME_MISMATCH', 'All Manga parts must use the same output format', 'validate')
    }
    const partIndex = integer(part.partIndex, 'partIndex', 0, limits.maxParts - 1)
    const top = integer(part.top, 'top', 0, height - 1)
    const partWidth = integer(part.width, 'part width', 1, width)
    const partHeight = integer(part.height, 'part height', 1, limits.maxPartHeight)
    const size = integer(part.size, 'part size', 32, limits.maxPartBytes)
    const quality = part.quality == null ? null : Number(part.quality)
    if (quality !== null && (!Number.isFinite(quality) || quality < 0 || quality > 1)) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_QUALITY_INVALID', 'Part quality is invalid', 'validate')
    }
    if (partIndex !== index || partWidth !== width || top + partHeight > height) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_GEOMETRY_INVALID', 'Part index, width or bounds are invalid', 'validate')
    }
    if (index === 0 && top !== 0) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_GAP', 'First part must begin at the top', 'validate')
    }
    if (index > 0 && top !== previousEnd - limits.overlapPixels) {
      throw mangaDevicePartsError(422, 'MANGA_DEVICE_PART_GAP', 'Manga parts must have the expected two-pixel overlap', 'validate')
    }
    previousEnd = top + partHeight
    totalBytes += size
    return { partIndex, top, width: partWidth, height: partHeight, size, quality, mimeType }
  })

  if (previousEnd !== height || totalBytes > limits.maxTotalBytes) {
    throw mangaDevicePartsError(422, 'MANGA_DEVICE_PARTS_INCOMPLETE', 'Manga parts do not cover the page or exceed the byte limit', 'validate')
  }

  return { sourceWidth, sourceHeight, width, height, totalBytes, mimeType, parts }
}

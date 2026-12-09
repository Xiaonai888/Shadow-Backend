// Isolated cover policy. Does not alter the existing character profile/gallery rules.
export const COVER_MAX_BYTES = 512000
export const COVER_MAX_WIDTH = 1280
export const COVER_MAX_HEIGHT = 720
export const COVER_UPLOAD_SECONDS = 300
export const coverError = (code,statusCode=400) => Object.assign(new Error('Relationship cover request failed.'),{code,statusCode})
export function coverId(value) {
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw coverError('CR_COVER_INVALID')
  return value.toLowerCase()
}
export function coverUploadSpec(body) {
  const id=coverId(body?.request_id),bytes=body?.file_size
  if(body?.mime_type!=='image/webp')throw coverError('CR_COVER_TYPE',415)
  if(!Number.isSafeInteger(bytes)||bytes<30||bytes>COVER_MAX_BYTES)throw coverError('CR_COVER_SIZE',413)
  return {id,bytes}
}
export const coverTempKey=id=>`relationship-covers/temp/${coverId(id)}.webp`
export const coverFinalKey=id=>`relationship-covers/final/${coverId(id)}.webp`
// Verify RIFF length and the first WebP image/container dimensions from 30 bytes.
// This is header validation, not a complete decoder or malware scan.
export function validCoverHeader(bytes,expectedBytes) {
  if(!(bytes instanceof Uint8Array)||bytes.length<30||!Number.isSafeInteger(expectedBytes)||expectedBytes<30||expectedBytes>COVER_MAX_BYTES)return false
  const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4))
  const u16=i=>bytes[i]+bytes[i+1]*256
  const u24=i=>u16(i)+bytes[i+2]*65536
  const u32=i=>u24(i)+bytes[i+3]*16777216
  if(tag(0)!=='RIFF'||tag(8)!=='WEBP'||u32(4)+8!==expectedBytes||u32(16)<5||20+u32(16)+(u32(16)%2)>expectedBytes)return false
  let width,height
  switch(tag(12)){
    case 'VP8X':
      if(u32(16)!==10||(bytes[20]&2)!==0)return false
      width=u24(24)+1;height=u24(27)+1;break
    case 'VP8 ':
      if(u32(16)<10||(bytes[20]&1)!==0||bytes[23]!==0x9d||bytes[24]!==1||bytes[25]!==0x2a)return false
      width=u16(26)&0x3fff;height=u16(28)&0x3fff;break
    case 'VP8L': {
      if(bytes[20]!==0x2f||(bytes[24]&0xe0)!==0)return false
      const bits=u32(21);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;break
    }
    default:return false
  }
  return width>0&&height>0&&width<=COVER_MAX_WIDTH&&height<=COVER_MAX_HEIGHT&&width*9===height*16
}

const TYPES = new Set(['image/png','image/jpeg','image/webp']);
export function validateReceipt(file, maxBytes = 20 * 1024 * 1024) {
  if (!file || !TYPES.has(file.type) || !Number.isFinite(file.size) || file.size <= 0 || file.size > maxBytes) throw new Error('Choose a PNG, JPEG or WebP receipt within the size limit.');
  return file;
}
// Preserve the original if it is already smaller. Never silently crop a receipt.
export async function compressReceipt(file, {maxEdge=2400,maxBytes=4*1024*1024}={}) {
  validateReceipt(file);
  const bitmap=await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width*bitmap.height>60000000) throw Error('Receipt dimensions are unsupported.');
    const scale=Math.min(1,maxEdge/Math.max(bitmap.width,bitmap.height));
    if(scale===1 && file.size<=maxBytes)return file;
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Image compression unavailable.');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const quality of [.94,.88,.80]){
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob && blob.size<=maxBytes)return new File([blob], 'receipt.jpg',{type:'image/jpeg'});
    }
    throw Error('Receipt is too large. Choose a smaller readable image.');
  } finally {bitmap.close();}
}
// The trusted API adapter supplies a short-lived signed PUT URL and finalizes
// the existing receipt record. No Telegram credentials are sent to storage.
export async function uploadReceiptDirect(file,{prepare,finalize,allowedOrigins,fetchImpl=fetch,signal}={}){
  validateReceipt(file,4*1024*1024);
  if(typeof prepare!=='function'||typeof finalize!=='function'||!Array.isArray(allowedOrigins))throw Error('Receipt upload unavailable.');
  const ticket=await prepare({mime_type:file.type,file_size:file.size});
  if(ticket?.already_saved && ticket.receipt_path)return ticket;
  const url=new URL(ticket.uploadUrl);
  if(url.protocol!=='https:'||url.username||url.password||!allowedOrigins.includes(url.origin)||!ticket.uploadToken)throw Error('Invalid receipt upload destination.');
  const response=await fetchImpl(url.href,{method:'PUT',headers:{'Content-Type':file.type},body:file,credentials:'omit',redirect:'error',signal});
  if(!response.ok)throw Error('Receipt upload failed. Retry the existing payment; do not transfer again.');
  return finalize({upload_token:ticket.uploadToken,original_name:file.name||'receipt'});
}

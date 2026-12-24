// Native Telegram photo, never a Web Admin fallback.
export function nativeQrButton(id) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw Error('Invalid withdrawal ID');
  return {text:'📷 View QR',callback_data:`wdqr:${id}`};
}
export function nativeQrPhoto(withdrawal) {
  if (!['in_review','approved'].includes(withdrawal.status)) throw Error('Withdrawal is no longer open');
  const url=new URL(withdrawal.payment_method_snapshot?.qr_image_url || '');
  if(url.protocol!=='https:'||url.username||url.password) throw Error('QR unavailable');
  return {photo:url.href,caption:`Payment QR · $${Number(withdrawal.amount_usd).toFixed(2)}\nSave the image using Telegram.`,protect_content:false};
}

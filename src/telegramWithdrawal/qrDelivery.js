import {nativeQrPhoto} from './nativeQr.js';
// Caller must first authenticate webhook, report mapping and group administrator.
export async function deliverWithdrawalQr(api, chatId, withdrawal) {
  const photo=nativeQrPhoto(withdrawal);
  return api('sendPhoto',{chat_id:chatId,...photo});
}

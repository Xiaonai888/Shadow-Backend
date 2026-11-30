const repeats = new Set(['repeat the last answer','repeat your last answer','repeat the previous answer','សូមឆ្លើយសំណួរមុនម្តងទៀត','សូមឆ្លើយសំណួរមុនម្ដងទៀត','ប្រាប់ចម្លើយមុនម្តងទៀត','ប្រាប់ចម្លើយមុនម្ដងទៀត','ឆ្លើយម្តងទៀត','ឆ្លើយម្ដងទៀត','重复上一个回答','前の回答をもう一度','이전 답변을 다시 말해 줘'])
const key = text => text.normalize('NFC').trim().toLowerCase().replace(/[?？។!！.]+$/u,'').trim().replace(/\s+/gu,' ')
export function resolveAdminChatContext(input,messages=[]){
  if(!repeats.has(key(input.text)))return {question:input.text,settings:input.settings,repeated:false,missing:false}
  const previous=messages.slice(-20).reverse().find(row=>row.role==='user'&&typeof row.text==='string'&&!repeats.has(key(row.text)))
  if(!previous||previous.scope!==input.settings.scope||previous.language!==input.settings.language)return {question:input.text,settings:input.settings,repeated:false,missing:true}
  return {question:previous.text,settings:input.settings,repeated:true,missing:false}
}

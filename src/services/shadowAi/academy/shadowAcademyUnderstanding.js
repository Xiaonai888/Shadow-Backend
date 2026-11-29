const languages=new Set(['km','en','zh','ko','ja'])
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const signals=Object.freeze({
 preorder:/\bpre[ -]?order\b|កក់សៀវភៅ|预订|予約注文|예약\s*주문/iu,
 payment:/\b(?:payment|paid|refund|charge|otp|password)\b|ទូទាត់|បង់ប្រាក់|ទិញពេជ្រ|ពេជ្រអត់ចូល|ពាក្យសម្ងាត់|付款|退款|支付|결제|환불|支払い|返金/iu,
 support:/\b(?:error|broken|login|log in|cannot open|can't open|not working|help with my account)\b|បញ្ហា|បើកអត់បាន|ចូលអត់បាន|登录|打不开|エラー|ログイン|로그인|오류/iu,
 summary:/\b(?:summary|summari[sz]e|synopsis|what is this story about)\b|សង្ខេប|រឿងនេះនិយាយពី|概要|あらすじ|要約|总结|简介|요약|줄거리/iu,
 recommendation:/\b(?:recommend|suggest|something to read|what should i read|find me a story)\b|ណែនាំរឿង|រករឿង|រឿងអីអាន|ចង់អានរឿង|有.*推荐|推荐|おすすめ|推薦|추천|읽을.*책/iu,
 search:/\b(?:forgot the title|find the title|search for|forgot the name)\b|ភ្លេចចំណងជើង|រកចំណងជើង|忘了.*书名|タイトル.*忘|제목.*잊/iu,
 greeting:/^(?:hi|hello|hey|good morning|good evening|សួស្តី|សួស្ដី|ជំរាបសួរ|你好|您好|こんにちは|こんばんは|안녕하세요|안녕)[\s\p{P}\p{S}]*$/iu,
 thanks:/^(?:thanks|thank you|អរគុណ|អគុណ|谢谢|ありがとう|감사합니다|고마워)[\s\p{P}\p{S}]*$/iu,
 frustration:/\b(?:angry|frustrated|annoyed|upset)\b|ខឹង|ធុញ|មួម៉ៅ|生气|腹が立|화가/iu,
 boredom:/\b(?:bored|boring)\b|អផ្សុក|无聊|退屈|심심/iu,
 noSpoilers:/\b(?:no spoilers?|spoiler[- ]free|don't spoil)\b|កុំ.*(?:spoil|បង្ហើប)|不剧透|ネタバレなし|스포일러 없이/iu,
 short:/\b(?:short|quick read)\b|ខ្លី|短篇|短い|짧은/iu,
 complete:/\b(?:completed|finished|complete series)\b|ចប់|បញ្ចប់|完结|完結|완결/iu,
 free:/\b(?:free|no diamonds|no money)\b|ឥតគិតថ្លៃ|អត់មានពេជ្រ|មិនប្រើពេជ្រ|免费|無料|무료/iu,
})
export function understandAcademyMessage({message,language='km'}={}){
 if(typeof message!=='string'||Buffer.byteLength(message,'utf8')>8000||unsafe.test(message)||!languages.has(language))throw new TypeError('Invalid Academy message')
 const text=message.normalize('NFKC').trim().replace(/\s+/gu,' ')
 if(!text||[...text].length>2000)throw new TypeError('Invalid Academy message')
 const has=key=>signals[key].test(text)
 const intent=has('preorder')?'preorder':has('payment')?'payment_support':has('support')?'support':has('summary')?'summary':has('search')?'search':has('recommendation')||has('boredom')?'recommendation':has('greeting')?'greeting':has('thanks')?'thanks':'unknown'
 return Object.freeze({intent,language,tone:has('frustration')?'frustrated':has('boredom')?'bored':'neutral',preferences:Object.freeze({short:has('short')&&!/\b(?:not|no)\s+short\b|មិនចង់.*ខ្លី|不要短篇/iu.test(text),completed:has('complete')&&!/\b(?:not|no)\s+(?:completed|finished)\b|មិនទាន់ចប់|未完结/iu.test(text),free:has('free')&&!/\b(?:not|no)\s+free\b|មិនចង់.*ឥតគិតថ្លៃ/iu.test(text),no_spoilers:has('noSpoilers')})})
}

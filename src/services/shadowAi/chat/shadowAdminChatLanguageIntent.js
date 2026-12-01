const messages={
  km:{capability:'ខ្ញុំអាចឆ្លើយសំណួរមូលដ្ឋានជាភាសាខ្មែរ អង់គ្លេស ចិន ជប៉ុន និងកូរ៉េបាន។ ការឆ្លើយសំណួរទូទៅនៅមានកម្រិត ហើយចម្លើយអំពី Shadow ពឹងផ្អែកលើចំណេះដឹងដែលមាន។',switch:'បាន! យើងអាចបន្តជាភាសាខ្មែរ។'},
  en:{capability:'I can handle basic conversations in Khmer, English, Chinese, Japanese and Korean. General language understanding is still limited, and answers about Shadow depend on available knowledge.',switch:'Yes! We can continue in English.'},
  zh:{capability:'我支持高棉语、英语、中文、日语和韩语的基本对话。一般语言理解仍有限，Shadow 相关回答取决于现有知识。',switch:'好的！我们可以继续用中文交流。'},
  ja:{capability:'クメール語、英語、中国語、日本語、韓国語の基本的な会話に対応しています。一般的な言語理解には限界があり、Shadow に関する回答は既存の知識に基づきます。',switch:'はい！日本語で続けましょう。'},
  ko:{capability:'크메르어, 영어, 중국어, 일본어, 한국어의 기본 대화를 지원합니다. 일반 언어 이해에는 한계가 있으며 Shadow 관련 답변은 기존 지식에 따라 제공됩니다.',switch:'네! 한국어로 계속 대화할 수 있어요.'}
}
const english='(?:english|khmer|chinese|japanese|korean)'
const khmer='(?:ខ្មែរ|អង់គ្លេស|ចិន|ជប៉ុន|កូរ៉េ)'
const capability=new RegExp(`^(?:(?:can|do) you (?:speak|understand|know) (?:${english}|both languages)|what languages (?:can|do) you (?:speak|understand|support)|(?:តើ)?(?:អ្នក)?(?:ចេះ|អាច)(?:និយាយ|ប្រើ|យល់)?(?:ភាសា)?${khmer}(?:បាន)?(?:អត់|ទេ|ដែរឬទេ|ឬទេ)?|(?:តើ)?(?:អ្នក)?ចេះ(?:និយាយ)?ភាសាអ្វីខ្លះ)$`,'iu')
const change=new RegExp(`^(?:can we (?:speak|continue in) ${english}|(?:please )?(?:speak|reply|answer|continue)(?: in)? ${english}(?: please)?|${english} please|(?:សូម|ជួយ)?(?:និយាយ|ឆ្លើយ|បន្ត)(?:ជា)?(?:ភាសា)?${khmer}(?:បានទេ|ផង)?)$`,'iu')
const names={english:'en',khmer:'km',chinese:'zh',japanese:'ja',korean:'ko','ខ្មែរ':'km','អង់គ្លេស':'en','ចិន':'zh','ជប៉ុន':'ja','កូរ៉េ':'ko'}
export function answerChatLanguageIntent(question,language){
  if(typeof question!=='string'||!messages[language])return null
  const text=question.normalize('NFKC').trim().replace(/[?？!！.。។]+$/u,'').trim().replace(/\s+/gu,' ')
  const normalized=/[\p{Script=Khmer}]/u.test(text)?text.replace(/\s+/gu,''):text
  if(capability.test(normalized))return {kind:'answer',text:messages[language].capability}
  if(change.test(normalized)){
    const target=Object.entries(names).find(([name])=>normalized.toLowerCase().includes(name))?.[1]
    if(target===language)return {kind:'answer',text:messages[language].switch}
    return null
  }
  return null
}

import {chatError} from './shadowAdminChatInput.js'
import {resolveAdminChatContext} from './shadowAdminChatContext.js'
const replies={
  km:{unknown:'ខ្ញុំមិនទាន់មានចម្លើយដែលអាចបញ្ជាក់បានសម្រាប់សំណួរនេះទេ។ អ្នកអាចបន្ថែមចំណេះដឹងតាម Teach AI។',blocked:'សំណួរនេះមិនស្ថិតក្នុងមុខងាររបស់ Local Engine បច្ចុប្បន្នទេ។',long:'Knowledge V2 ទទួលសំណួររហូតដល់ 240 អក្សរ។ សូមបំបែកសំណួរជាផ្នែកខ្លីៗ។',missing:'សូមបញ្ជាក់សំណួរដែលអ្នកចង់ឱ្យខ្ញុំឆ្លើយម្តងទៀត។',live:'សំណួរនេះត្រូវការទិន្នន័យការកក់បច្ចុប្បន្ន។ វាមិនមែនជាចម្លើយថេរទេ។ សូមប្រើ Pre-order Simulation សម្រាប់តេស្ត។',simulation:'លទ្ធផលសាកល្បង Local AI (ទិន្នន័យគំរូ មិនមែនការកក់ពិត)៖'},
  en:{unknown:'I do not have a verified answer yet. Use Teach AI to add knowledge.',blocked:'This request is outside the capabilities of the current local engine.',long:'Knowledge V2 supports questions up to 240 characters. Please split the question into shorter parts.',missing:'Please specify the question you want me to answer again.',live:'This question requires current booking data, not a stored answer. Use Pre-order Simulation for a test.',simulation:'Local AI test result (sample data; no real booking):'},
  zh:{unknown:'我暂时没有经过核实的答案。可通过 Teach AI 添加知识。',blocked:'此请求超出当前本地引擎的能力范围。',long:'Knowledge V2 支持最多 240 字符的问题，请分成较短的问题。',missing:'请说明您希望我重新回答的问题。',live:'此问题需要实时预订数据。请使用预订模拟进行测试。',simulation:'本地 AI 测试结果（示例数据，非真实预订）：'},
  ja:{unknown:'確認できる回答がまだありません。Teach AI で知識を追加できます。',blocked:'現在のローカルエンジンの対応範囲外です。',long:'Knowledge V2 の質問は最大240文字です。短い質問に分けてください。',missing:'もう一度回答してほしい質問を指定してください。',live:'現在の予約データが必要です。テストには予約シミュレーションを使用してください。',simulation:'ローカルAIテスト結果（サンプルデータ、実際の予約ではありません）：'},
  ko:{unknown:'아직 검증된 답변이 없습니다. Teach AI로 지식을 추가할 수 있습니다.',blocked:'현재 로컬 엔진의 지원 범위를 벗어난 요청입니다.',long:'Knowledge V2 질문은 최대 240자입니다. 짧은 질문으로 나누어 주세요.',missing:'다시 답변할 질문을 알려 주세요.',live:'현재 예약 데이터가 필요한 질문입니다. 테스트는 예약 시뮬레이션을 이용해 주세요.',simulation:'로컬 AI 테스트 결과(예시 데이터, 실제 예약 아님):'}
}
const unavailable=()=>chatError('ENGINE_UNAVAILABLE','AI reply engine is unavailable.',503)
const bounded = value=>typeof value==='string'&&value.trim()&&value.length<=12000?value.trim():null
export function createShadowAdminChatReply({qaTest,simulate,conversation=null,findKnowledge=null,academyReference=null}={}){
  if(typeof qaTest!=='function'||typeof simulate!=='function')throw new TypeError('Existing QA and simulation engines required')
  for(const fn of [conversation,findKnowledge,academyReference])if(fn!==null&&typeof fn!=='function')throw new TypeError('Invalid chat dependency')
  return async function reply(input,messages){
    const start=performance.now(),context=resolveAdminChatContext(input,messages),{question,settings}=context
    const words=replies[settings.language]??replies.en
    const output=(text,kind='unknown',source='admin_chat_context',version=null)=>({text,kind,source,processing_ms:Math.max(0,Math.round(performance.now()-start)),knowledge_version:Number.isSafeInteger(version)&&version>0?version:null})
    if(context.missing)return output(words.missing)
    try{
      if(settings.mode==='preorder_simulation'){
        const result=await simulate({task:'reader_message',text:question,scenario:'empty'})
        if(result?.test_only!==true||result.order_created!==false||result.payment_created!==false||result.inventory_reserved!==false||!result.result)throw unavailable()
        const {intent,question:topic,validation}=result.result
        const details={intent,topic,missing:validation?.missing,issues:validation?.issues,ready:validation?.ready}
        return output(words.simulation+'\n'+JSON.stringify(details,null,2),'live','local_preorder_simulation')
      }
      const query={mode:settings.mode,scope:settings.scope,language:settings.language,question}
      if(settings.scope==='general'&&conversation){
        const basic=await conversation({...query,phase:'basic'})
        if(basic?.kind==='answer'&&bounded(basic.text))return output(basic.text,'answer','academy_conversation')
      }
      if(question.length>240)return output(words.long)
      const result=await qaTest({mode:settings.mode,scope:settings.scope,language:settings.language,question})
      if(result?.test_only!==true||!['answer','unknown','blocked','live'].includes(result.kind))throw unavailable()
      if(result.kind==='unknown'&&settings.scope!=='preorder'){
        if(settings.scope==='general'&&conversation){
          const route=await conversation({...query,phase:'protected'})
          if(route?.kind==='live')return output(words.live,'live','academy_protected_route')
        }
        if(settings.mode==='full_knowledge'&&findKnowledge){
          const match=await findKnowledge(query)
          if(match?.status==='conflict')return output(words.unknown,'unknown','knowledge_scope_conflict',match.version)
          if(match?.status==='answer'&&bounded(match.text))return output(match.text,'answer','knowledge_cross_scope',match.version)
        }
        if(settings.scope==='general'&&conversation){
          const followup=await conversation({...query,phase:'followup'})
          if(followup?.kind==='live')return output(words.live,'live','academy_protected_route')
          if(followup?.kind==='unknown'&&bounded(followup.text))return output(followup.text,'unknown','academy_conversation')
        }
        if(settings.mode==='full_knowledge'&&settings.scope==='general'&&academyReference){
          const reference=await academyReference(query)
          if(reference?.status==='exact_answer'&&bounded(reference.answer)){
            const label={km:'ឯកសារយោង Academy (មិនទាន់បញ្ជាក់ថាបាន Publish ក្នុង Knowledge V2)៖',en:'Academy reference (not confirmed as published in Knowledge V2):',zh:'Academy 参考资料（未确认已在 Knowledge V2 发布）：',ja:'Academy 参考資料（Knowledge V2 での公開は未確認）：',ko:'Academy 참고 자료 (Knowledge V2 게시 여부 미확인):'}[settings.language]
            return output(label+'\n\n'+reference.answer,'unknown','academy_reference')
          }
        }
      }
      const source=typeof result.source==='string'&&result.source.length<=120?result.source:'local_rules'
      const text=result.kind==='answer'?bounded(result.answer):words[result.kind]
      if(!text)throw unavailable()
      return output(text,result.kind,source,result.knowledge_version)
    }catch(e){
      if(e?.code==='SHADOW_AI_QA_BUSY')throw chatError('ENGINE_BUSY','AI is busy. Try again.',429)
      if(e?.statusCode===400)throw chatError('ENGINE_INPUT','The local engine could not process this input.',400)
      throw unavailable()
    }
  }
}

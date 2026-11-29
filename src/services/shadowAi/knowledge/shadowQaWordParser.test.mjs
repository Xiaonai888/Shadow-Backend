import test from 'node:test'
import assert from 'node:assert/strict'
import { parseShadowQaWordText as parse } from './shadowQaWordParser.js'

test('English and Khmer labels with multiline answers',()=>{
  assert.deepEqual(parse('Q: How to book?\r\nA: Open Author Page.\r\nChoose a book.\r\n\r\nសំណួរ៖ កក់ដូចម្តេច?\r\nចម្លើយ៖ ជ្រើសសៀវភៅ'), [{question:'How to book?',answer:'Open Author Page.\nChoose a book.',line:1},{question:'កក់ដូចម្តេច?',answer:'ជ្រើសសៀវភៅ',line:5}])
})
test('Chinese Japanese Korean labels',()=>assert.equal(parse('问题：如何购买？\n答案：打开商店\n質問：どこ？\n回答：ここ\n질문: 어디?\n답변: 여기').length,3))
test('missing or repeated labels fail closed',()=>{for(const text of ['A: answer','Q: missing','Q: first\nQ: second\nA: answer','Q: hi\nA: answer\nA: repeated','Title\nQ: hi\nA: answer','Q: ?\nA: answer','Q: hi\nA: '])assert.throws(()=>parse(text),{code:'SHADOW_AI_QA_WORD_INVALID'})})
test('limits and control characters',()=>{for(const text of ['Q: '+ 'x'.repeat(241)+'\nA: ok','Q: hi\nA: '+'x'.repeat(2001),'Q: hi\nA: x\u0000',Array.from({length:51},(_,i)=>`Q: q${i}\nA: answer`).join('\n')])assert.throws(()=>parse(text),{code:'SHADOW_AI_QA_WORD_INVALID'})})
test('error contains source line without content',()=>assert.throws(()=>parse('Q: okay\nA: fine\n\nQ: incomplete'),e=>e.line===4&&!e.message.includes('incomplete')))

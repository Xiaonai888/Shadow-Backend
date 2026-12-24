const id=/^(0|[1-9]\d{0,19})$/;
export function revisionMatches(binding,position){
 return !!binding&&!!position&&typeof binding.lastTradeId==='string'&&id.test(binding.lastTradeId)&&binding.lastTradeId===position.lastTradeId&&typeof binding.lastExecutedAt==='string'&&Number.isFinite(Date.parse(binding.lastExecutedAt))&&binding.lastExecutedAt===position.lastExecutedAt&&binding.accountId===position.accountId&&binding.symbol===position.symbol;
}

// Pure classification of the existing manual probe's output; never authorizes execution.
export function classifyVerificationEvidence(value) {
  const v=value??{};
  const safe=v.researchOnly===true&&v.executionAllowed===false;
  const verified=safe&&v.status==='PUBLIC_TESTNET_MARKET_VERIFIED'&&v.symbol==='BTCUSDT'&&v.interval==='1h'&&v.candles===50&&v.requests===2&&v.exchangeEventVerified===false;
  const blocked=safe&&v.status==='PUBLIC_TESTNET_MARKET_CHECK_FAILED'&&v.reason==='HTTP_451_REGION_RESTRICTED'&&v.httpStatus===451&&((v.stage==='CANDLES'&&v.requests===1)||(v.stage==='BOOK_QUOTE'&&v.requests===2));
  return Object.freeze({status:verified?'VERIFIED':blocked?'BLOCKED':'FAILED',publicVerified:verified,executionAllowed:false,researchOnly:true});
}

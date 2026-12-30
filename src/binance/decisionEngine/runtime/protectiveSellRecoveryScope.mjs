// Bind a held diagnostic to the exact server-owned account and order.
export function protectiveSellRecoveryScope({accountId,plan,held}={}) {
 if(typeof accountId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(accountId)||!plan||plan.side!=='SELL'||!/^shd_[a-f0-9]{32}$/.test(plan.id??'')||! /^[A-Z0-9]{2,16}USDT$/.test(plan.symbol??'')||held?.status!=='RECOVERY_LOOKUP_REQUIRED'||held.executionAllowed!==false||held.orderId!==plan.id||held.symbol!==plan.symbol)return null;
 return Object.freeze({accountId,reservationId:plan.id});
}

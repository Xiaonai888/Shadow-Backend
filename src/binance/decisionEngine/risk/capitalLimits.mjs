import {positive,nonnegative,ONE} from './riskConfig.mjs';
export function checkCapital({account,config,cost,loss}){
 const equity=positive(account.equity),available=nonnegative(account.available),exposure=nonnegative(account.exposure),dailyLoss=nonnegative(account.dailyLoss);
 if(!Number.isSafeInteger(account.openPositions)||account.openPositions<0||available>equity||exposure>equity)throw Error('INVALID_ACCOUNT');
 if(account.openPositions>=config.maxPositions)return 'POSITION_LIMIT';
 if(cost>available)return 'INSUFFICIENT_CAPITAL';
 if(cost*ONE>equity*config.maxPositionFraction)return 'POSITION_SIZE_LIMIT';
 if((exposure+cost)*ONE>equity*config.maxExposureFraction)return 'EXPOSURE_LIMIT';
 if(loss*ONE>equity*config.maxLossFraction)return 'TRADE_LOSS_LIMIT';
 if((dailyLoss+loss)*ONE>=equity*config.maxDailyLossFraction)return 'DAILY_LOSS_LIMIT';
 return null;
}

export function validateStrategyConfig(c){
 if(!c||typeof c.version!=='string'||!c.version.trim()||!Number.isFinite(c.maxSignalAgeMs)||c.maxSignalAgeMs<=0||c.maxSignalAgeMs>30000)throw Error('INVALID_STRATEGY_CONFIG');
 for(const k of ['minRsi','maxRsi','minRoc','minRelativeVolume'])if(!Number.isFinite(c[k]))throw Error('INVALID_THRESHOLD');
 if(c.minRsi<0||c.maxRsi>100||c.minRsi>=c.maxRsi||c.minRoc<=0||c.minRelativeVolume<=0)throw Error('INVALID_THRESHOLD');
 return c;
}

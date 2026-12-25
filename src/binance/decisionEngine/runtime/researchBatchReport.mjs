const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});
export function sanitizeResearchBatchReport(report){
 if(report?.researchOnly!==true||report.executionAllowed!==false)return deny('INVALID_REPORT');
 if(report.status!=='RESEARCH_REPORT_READY')return deny(['DISABLED','BUSY','THROTTLED','PREVIEW_SCOPE_BLOCKED','PREVIEW_UNAVAILABLE','INVALID_SCAN_RESULT'].includes(report.status)?report.status:'REPORT_UNAVAILABLE');
 if(!Array.isArray(report.items)||report.items.length>10||report.items.length<1||report.returned!==report.items.length||report.scanned!==report.returned||report.omitted!==0)return deny('INVALID_REPORT');
 const seen=new Set(),items=[];
 for(const x of report.items){if(x?.researchOnly!==true||x.executionAllowed!==false||typeof x.symbol!=='string'||!/^[A-Z0-9]{2,16}USDT$/.test(x.symbol)||seen.has(x.symbol)||!['WAIT','RESEARCH_CANDIDATE','MARKET_UNAVAILABLE','STOPPED'].includes(x.status))return deny('INVALID_REPORT');seen.add(x.symbol);items.push(Object.freeze({symbol:x.symbol,status:x.status,researchOnly:true,executionAllowed:false}));}
 return Object.freeze({...deny('RESEARCH_REPORT_READY'),scanned:items.length,returned:items.length,omitted:0,items:Object.freeze(items)});
}

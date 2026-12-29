export function createDailySpinRateLimit({maxKeys=2048,now=Date.now}={}){
 const buckets=new Map(); const rules={claim:[3,10000],status:[10,60000]};
 return (id,action)=>{if(!Object.hasOwn(rules,action)) return false;
 const [limit,window]=rules[action], key=JSON.stringify([id,action]), t=now();
 let b=buckets.get(key); if(b && b.until<=t){buckets.delete(key);b=null;}
 if(!b){if(buckets.size>=maxKeys){for(const [k,v] of buckets) if(v.until<=t) buckets.delete(k);}
 if(buckets.size>=maxKeys) return false; b={count:0,until:t+window};buckets.set(key,b);}
 if(b.count>=limit)return false; b.count++;return true;};
}

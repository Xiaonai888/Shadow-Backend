export function assertEvidenceCoverage(intent, batch, now = Date.now()) {
 if (!intent?.accountId || !/^[A-Z0-9]{2,16}USDT$/.test(intent.symbol) || batch?.accountId !== intent.accountId || !Number.isSafeInteger(batch.at) || batch.at > now || now-batch.at > 15000 || !Array.isArray(batch.positions) || !Array.isArray(batch.quotes) || batch.positions.length > 20 || batch.quotes.length > 21) throw Error('INVALID_EVIDENCE');
 const required = new Set([intent.symbol]), positions = new Set(), quotes = new Map();
 for (const p of batch.positions) { if (!/^[A-Z0-9]{2,16}USDT$/.test(p.symbol) || positions.has(p.symbol) || p.quote_asset !== 'USDT' || p.base_asset+p.quote_asset !== p.symbol) throw Error('INVALID_POSITION'); positions.add(p.symbol); required.add(p.symbol); }
 for (const q of batch.quotes) { if (!required.has(q.symbol) || quotes.has(q.symbol) || !Number.isSafeInteger(q.observedAt) || q.observedAt > now || now-q.observedAt > 15000) throw Error('INVALID_QUOTE'); quotes.set(q.symbol,q); }
 if (quotes.size !== required.size) throw Error('MISSING_QUOTE');
 return quotes;
}

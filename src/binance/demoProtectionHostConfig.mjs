// Server-owned configuration. Never accept flags from request bodies.
export function readDemoProtectionHostConfig(env = process.env) {
 const enabled = env.BINANCE_DEMO_PROTECTION_PREVIEW === 'true';
 const trailingEnabled = env.BINANCE_DEMO_PROTECTION_TRAILING_PREVIEW === 'true';
 const raw = env.BINANCE_DEMO_PROTECTION_TRAILING_BPS ?? '200';
 if (typeof raw !== 'string' || !/^[1-9][0-9]{0,3}$/.test(raw) || Number(raw)>5000) throw Error('INVALID_TRAILING_BPS');
 return Object.freeze({enabled, trailingEnabled, trailingBps:Number(raw)});
}

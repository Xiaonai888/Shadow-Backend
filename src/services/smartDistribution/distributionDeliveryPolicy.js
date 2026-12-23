export const DELIVERY_INTERVAL = 15 * 60 * 1000;
export const DELIVERY_LIMIT = 100;
export const deliveryDay = (at) => new Date(at + 7 * 3600000).toISOString().slice(0,10);
export function selectDeliveryEvents(rows, sent, now = Date.now()) {
 const unique = new Map();
 for (const row of rows) {
  if (!['impression','click'].includes(row.action) || row.section !== 'you_might_like' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.storyId) || deliveryDay(row.at) !== deliveryDay(now)) continue;
  const key = `${row.storyId.toLowerCase()}:${row.action}`;
  if (!sent.has(key)) unique.set(key,{storyId:row.storyId,action:row.action,section:row.section});
 }
 return [...unique].slice(0, DELIVERY_LIMIT);
}

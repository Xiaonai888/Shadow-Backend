// Preserve the server-verified original PDF price at checkout for future
// Affiliate settlement. No payment, wallet, eligibility or entitlement writes.
// Never build this snapshot from the browser cart or today's product price at
// settlement. Existing checkout/promotion verification remains authoritative.
function priceCents(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const text = String(value).trim()
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

// Called by the two existing server-side checkout builders with their already
// priced items and canonical attribution. Never changes payable amounts or
// the old attribution source/promotion fields. An unprovable price produces
// no new snapshot, rather than blocking a normal purchase or guessing a price.
export function attachSellerPdfCheckoutPriceSnapshots(attribution, orderItems) {
  if (!attribution || !Array.isArray(attribution.items) || !Array.isArray(orderItems) ||
      attribution.items.length !== orderItems.length) return attribution
  const seen = new Set()
  const repeated = new Set()
  for (const item of orderItems) {
    const id = String(item?.product_id || '')
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  return {
    ...attribution,
    items: attribution.items.map((entry, index) => {
      const item = orderItems[index]
      if (!entry || !item || entry.product_type !== 'pdf' ||
          String(item.product_type || '').toLowerCase() !== 'pdf' ||
          !entry.product_id || entry.product_id !== String(item.product_id) ||
          repeated.has(entry.product_id) || item.quantity !== 1 || entry.quantity !== 1) return entry
      const original = priceCents(item.seller_original_price_usd)
      const authorPrice = priceCents(item.seller_author_price_usd)
      const paid = priceCents(item.unit_price_usd)
      if (original === null || authorPrice === null || paid === null ||
          paid > authorPrice || authorPrice > original ||
          priceCents(item.total_usd) !== paid || priceCents(entry.unit_price_usd) !== paid) return entry
      if (entry.source === 'author_store') {
        if (item.discover_promotion_snapshot || paid !== authorPrice) return entry
      } else if (entry.source === 'discover_promotion') {
        const promo = item.discover_promotion_snapshot
        if (!promo || priceCents(promo.original_price_usd) !== original ||
            priceCents(promo.author_price_usd) !== authorPrice ||
            priceCents(promo.promotion_price_usd) !== paid ||
            priceCents(entry.original_price_usd) !== original ||
            priceCents(entry.author_price_usd) !== authorPrice) return entry
      } else return entry
      return {
        ...entry,
        seller_price_snapshot_v1: {
          original_price_usd: original / 100,
          author_price_usd: authorPrice / 100,
          paid_price_usd: paid / 100,
        },
      }
    }),
  }
}

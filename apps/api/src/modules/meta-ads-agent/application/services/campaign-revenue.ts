import type { MetaAdsAdSales, MetaAdsAttributedOrder, MetaAdsCurrencySales, MetaAdsPurchaseSignalStatus } from "@zyon/shared-types";

function zero(currency:string):MetaAdsCurrencySales {
  return {currency,paidOrders:0,confirmedRevenueCents:0,refundedCents:0};
}

function accumulate(total:MetaAdsCurrencySales, order:MetaAdsAttributedOrder) {
  total.paidOrders++;
  total.confirmedRevenueCents += order.netRevenueCents;
  total.refundedCents += order.refundedCents;
  if (!Number.isSafeInteger(total.confirmedRevenueCents) || !Number.isSafeInteger(total.refundedCents)) {
    throw new RangeError("campaign_total_overflow");
  }
}

export function creditLine(order:MetaAdsAttributedOrder) {
  return order.origin.origins?.find(o => o.roles.some(r => r.role === "credit"));
}

// Aggregate the complete cohort before taking the page. A missing ad belongs to its own group.
export function campaignRevenue(orders:MetaAdsAttributedOrder[], defaultCurrency:string) {
  const currencies = new Map<string, MetaAdsCurrencySales>();
  const ads = new Map<string, MetaAdsAdSales>();
  const signalCounts:Record<MetaAdsPurchaseSignalStatus,number> = {not_authorized:0,pending:0,accepted:0,failed:0,unknown:0};
  for (const order of orders) {
    const {currency,origin} = order;
    const credit = creditLine(order);
    const adId = credit?.adId ?? null;
    const key = currency + ":" + (adId ?? "");
    const group = ads.get(key) ?? {...zero(currency),adId,adName:credit?.adName ?? null};
    const subtotal = currencies.get(currency) ?? zero(currency);
    group.adName ??= credit?.adName ?? null;
    accumulate(subtotal,order);
    accumulate(group,order);
    currencies.set(currency,subtotal);
    ads.set(key,group);
    signalCounts[origin.signalStatus]++;
  }
  const byCurrency = [...currencies.values()].sort((a,b)=>a.currency.localeCompare(b.currency));
  const byAd = [...ads.values()].sort((a,b)=>a.currency.localeCompare(b.currency)
    || Number(!a.adId)-Number(!b.adId) || (a.adId ?? "").localeCompare(b.adId ?? ""));
  const single = byCurrency.length > 1 ? null : byCurrency[0] ?? zero(defaultCurrency);
  return {byCurrency,byAd,signalCounts,paidOrders:orders.length,currency:single?.currency ?? null,
    confirmedRevenueCents:single?.confirmedRevenueCents ?? null,refundedCents:single?.refundedCents ?? null};
}

import test from "node:test";
import assert from "node:assert/strict";
import {
  readSettlementSummary,
  settlementSummary,
} from "./settlement-summary.public-api.js";
const event = {
  provider: "asaas",
  paymentIntentId: "a",
  confirmedAt: new Date("2026-11-01T01:00:00Z"),
  confirmedMerchantNetCents: 9123,
  confirmedPlatformFeeCents: 0,
  confirmedProviderFeeCents: null,
};
const hold = {
  provider: "asaas",
  paymentIntentId: "a",
  holdUntil: event.confirmedAt,
  merchantNetCents: 9123,
  status: "held",
};
test("FIN-03 confirmed net already includes fees and repeated observations count once", () => {
  const result = settlementSummary(
    [event, event],
    [hold, { ...hold, paymentIntentId: "b", merchantNetCents: 1500 }]
  );
  assert.equal(result.received_brl, 91.23);
  assert.equal(result.platform_fee_brl, 0);
  assert.equal(result.provider_fee_brl, null);
  assert.equal(result.pending_brl, 15);
  assert.equal(result.items[0].date, "2026-10-31");
});
test("FIN-07 missing provider evidence is not zero", async () => {
  const scoped = async ({ where }: { where: { merchantId: string } }) => {
    assert.equal(where.merchantId, "shop");
    return [];
  };
  const result = await readSettlementSummary(
    {
      paymentSettlement: { findMany: scoped },
      paymentHold: { findMany: scoped },
    } as never,
    "shop",
    new Date(),
    new Date()
  );
  assert.equal(result.received_brl, null);
  assert.equal(result.pending_brl, null);
  assert.equal(result.platform_fee_brl, null);
});

test("FIN-07 incomplete fees invalidate only their group and total, keeping confirmed zeros", () => {
  const zero = {...event, paymentIntentId:"b", confirmedProviderFeeCents:0};
  const other = {...zero, paymentIntentId:"c", provider:"stripe"};
  for (const rows of [[event,zero,other],[other,zero,event]]) {
    const summary=settlementSummary(rows,[]);
    assert.equal(summary.provider_fee_brl,null);
    assert.equal(summary.platform_fee_brl,0);
    const fees=summary.items.filter(item=>item.kind==="provider_fee");
    assert.equal(fees.find(item=>item.provider==="asaas")?.amount_brl,null);
    assert.equal(fees.find(item=>item.provider==="stripe")?.amount_brl,0);
  }
  const enriched=settlementSummary([event,{...event,confirmedProviderFeeCents:125}],[]);
  assert.equal(enriched.provider_fee_brl,1.25);
});

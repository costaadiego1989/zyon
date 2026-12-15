import { test } from "node:test";
import assert from "node:assert/strict";
import { eligibleBase } from "./eligibility.js";
test("SALES-07 Confirmação da venda", async () => {
  const b={version:1,currency:"BRL",itemsSubtotalCents:30000,discountCents:3000,cashbackCents:2000,cashbackReservationId:"r",shippingCents:1500,platformFeeCents:200,totalCents:26700};
  const p={amountBreakdown:b,status:"approved",amountCents:26700,approvedAmountCents:26700,currency:"BRL",merchantId:"m",providerPaymentId:"pay",sessionId:"s"};
  const o={merchantId:"m",externalOrderId:"pay",sessionId:"s",currency:"BRL",completedAt:new Date(2000),orderTotal:265};
  assert.equal(eligibleBase(o,p,new Date(1000)),25000);
  for(const patch of [{status:"pending"},{amountBreakdown:null},{merchantId:"n"},{approvedAmountCents:300},{providerPaymentId:"p"},{sessionId:"x"},{currency:"USD"}])
    assert.equal(eligibleBase(o,{...p,...patch},new Date(1000)),null);
  assert.equal(eligibleBase(o,p,new Date(3000)),null);
});

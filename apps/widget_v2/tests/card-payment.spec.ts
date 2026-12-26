import test from "node:test";
import assert from "node:assert/strict";
import { cardStep, submitCard, cardLabels, type CardStep } from "../src/lib/card-payment";

function provider(status: string, next = "succeeded") {
  const confirms: unknown[][] = [];
  const stripe = {
    retrievePaymentIntent: async () => ({ paymentIntent: { status } }),
    confirmCardPayment: async (...args: unknown[]) => { confirms.push(args); return { paymentIntent: { status: next } }; },
  } as unknown as Parameters<typeof submitCard>[0];
  return { confirms, submit: (displayed: CardStep, current = true) =>
    submitCard(stripe, "offline", displayed, {} as NonNullable<Parameters<typeof submitCard>[3]>, () => current) };
}

test("an empty card requires details, never bank authentication", async () => {
  const f = provider("requires_payment_method", "requires_action");
  assert.equal(await f.submit("details"), "authenticate");
  assert.deepEqual(f.confirms, [["offline", { payment_method: { card: {} } }]]);
  assert.equal(cardStep({ status: "requires_confirmation", payment_method: null }), "details");
  assert.equal(cardStep({ status: "requires_confirmation", payment_method: "saved" }), "confirm");
  for (const language of ["pt-BR", "es-ES", "en-US"]) {
    const labels = cardLabels(language);
    assert.notEqual(labels.details, labels.authenticate);
    assert.notEqual(labels.pay, labels.check);
  }
});

test("bank authentication keeps the same payment method", async () => {
  const f = provider("requires_action");
  assert.equal(await f.submit("authenticate"), "received");
  assert.deepEqual(f.confirms, [["offline"]]);
});

test("a check, a changed intent state or a stale screen cannot confirm a charge", async () => {
  for (const status of ["requires_payment_method", "requires_action", "succeeded", "processing",
    "requires_capture", "canceled", "unknown"]) {
    const f = provider(status);
    for (const step of ["processing", "received", "unavailable"] as const) await f.submit(step);
    await f.submit("details", false);
    await f.submit(status === "requires_payment_method" ? "authenticate" : "details");
    assert.deepEqual(f.confirms, []);
  }
});

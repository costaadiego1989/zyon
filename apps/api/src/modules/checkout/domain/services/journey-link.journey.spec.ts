import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckoutSession } from "@zyon/shared-types";
import { CheckoutSessionBindingAdapter } from "../../../meta-ads-agent/infrastructure/checkout-session-binding.adapter.js";
import { checkoutBinding, resolve, type JourneySession } from "./journey-link.js";

const merchantId = "store-a";
const conversation: JourneySession = { merchantId, sessionKind: "conversation", sessionId: "conversation-1", revision: 0 };
const cart: JourneySession = { merchantId, sessionKind: "cart", sessionId: "cart-1", revision: 0 };
const checkout: JourneySession = { merchantId, sessionKind: "checkout", sessionId: "checkout-1", revision: 0 };

test("Zyon_FUN_05", () => {
  const contact = { phone: "11999999999", name: "Teste", email: "buyer@example.test", time: 1 };
  const second = { ...conversation, sessionId: "conversation-2" };
  const groups = resolve(merchantId, [{ ...conversation, ...contact }, { ...second, ...contact }]);
  assert.deepEqual(groups, [[conversation], [second]]);
});

test("verified checkout parent and conversation binding make one journey independently of arrival order", async () => {
  const adapter = new CheckoutSessionBindingAdapter({
    getSession: async (merchant, sessionId) => ({
      merchantId: merchant, sessionId, cart: { source: "storefront", cart_ref: cart.sessionId }
    }) as unknown as CheckoutSession
  });
  const linked = await checkoutBinding(adapter, checkout);
  assert.deepEqual(linked, { ...checkout, serverParent: cart });
  const group = resolve(merchantId, [linked, { ...cart, serverParent: conversation }, conversation, linked]);
  assert.deepEqual(group, [[checkout, cart, conversation]]);
});

test("a foreign checkout, a rotated conversation and a different session kind cannot alias a journey", async () => {
  const adapter = new CheckoutSessionBindingAdapter({
    getSession: async () => ({
      merchantId: "store-b", sessionId: checkout.sessionId, cart: { source: "storefront", cart_ref: cart.sessionId }
    }) as unknown as CheckoutSession
  });
  const rotated = { ...conversation, revision: 1 };
  const otherKind = { ...cart, sessionId: conversation.sessionId };
  assert.deepEqual(await checkoutBinding(adapter, checkout), checkout);
  assert.deepEqual(resolve(merchantId, [conversation, rotated, otherKind]), [[conversation], [rotated], [otherKind]]);
  assert.throws(() => resolve(merchantId, [{ ...checkout, serverParent: { ...cart, merchantId: "store-b" } }]), /journey_scope/);
  assert.throws(() => resolve("store-b", [cart]), /journey_scope/);
});

test("rejects invalid identities, cycles and conflicting parent evidence", () => {
  assert.deepEqual(resolve(merchantId, []), []);
  for (const invalid of [{ ...cart, revision: -1 }, { ...cart, revision: 2 ** 31 }, { ...cart, sessionId: " " }]) {
    assert.throws(() => resolve(merchantId, [invalid]), /journey_session/);
  }
  assert.throws(() => resolve(merchantId, [{ ...cart, serverParent: cart }]), /journey_cycle/);
  assert.throws(() => resolve(merchantId, [{ ...cart, serverParent: checkout }, { ...checkout, serverParent: cart }]), /journey_cycle/);
  assert.throws(() => resolve(merchantId, [{ ...checkout, serverParent: cart }, { ...checkout, serverParent: conversation }]), /journey_conflict/);
});

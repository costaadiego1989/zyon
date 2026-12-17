import test from "node:test";
import assert from "node:assert/strict";
import { detailTarget, groupProductCards } from "./conversation-products";
import { readStorefrontView, storefrontViewUrl, productShareUrl } from "./storefront-navigation";
import { rememberStorefrontReadUiActionCapability, storefrontReadUiActionRequest } from "./storefront-read-ui-action";
import type { ProductCardBlock } from "./types";

const card = (id: string): ProductCardBlock => ({
  type: "product_card", data: { id, name: "Mesmo nome", price: 12, priceFormatted: "R$ 12,00", inStock: true },
});

test("keeps all ten cards and adjacent actions in one scrollable product list", () => {
  const cards = Array.from({ length: 10 }, (_, i) => card("item-" + i));
  const reply = { type: "quick_replies" as const, data: { options: ["Mais produtos"] } };
  const result = groupProductCards([...cards, reply]);
  assert.deepEqual(result, [{ type: "product_carousel", data: { products: cards.map(c => c.data) } }, reply]);
  assert.equal(groupProductCards(result), result);
  assert.deepEqual(groupProductCards([cards[0]]), [cards[0]]);
});

test("opens the chosen ID even when names match and supports back-compatible links", () => {
  const id = detailTarget({ tool: "get_product_details", args: { productId: "item-2" } });
  assert.equal(id, "item-2");
  const href = storefrontViewUrl("https://example.org/store/store-a?show=cart", { productId: id, checkout: false, cart: false });
  const shared = productShareUrl("https://example.org", "store-a", id);
  assert.equal(shared, "https://example.org" + href);
  assert.equal(readStorefrontView(new URL(shared).search).productId, "item-2");
  assert.equal(readStorefrontView("?show=product&productId=item-2").productId, "item-2");
  assert.equal(detailTarget({ tool: "get_product_details", args: { productId: "../shop" } }), null);
  assert.equal(detailTarget({ tool: "search_products", args: { query: "*", categoryId: "footwear" } }), null);
});

test("typed product reads remain available to authorized chat clients", () => {
  const action = { tool: "get_product_details", args: { productId: "item-2" } };
  rememberStorefrontReadUiActionCapability("c", "m", { version: 1, tools: ["get_product_details"] });
  assert.deepEqual(storefrontReadUiActionRequest("c", "m", action), { ui_action_version: 1, ui_action: action });
  assert.equal(storefrontReadUiActionRequest("c", "another", action), undefined);
});

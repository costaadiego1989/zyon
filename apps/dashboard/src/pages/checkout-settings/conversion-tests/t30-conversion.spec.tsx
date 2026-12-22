/** @vitest-environment jsdom */
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import type { ConversionPreviewRequest, ConversionPreviewResult } from "@zyon/shared-types";
import { ConversionPreview } from "../components/ConversionPreview.js";
import { mount } from "./settings-fixture.js";
import { recommendConversion, editConversion } from "../lib/draft.js";
const value = editConversion(recommendConversion({}, "storefront"), "whatsapp", { strategy: "ticket" });
const click = (name: string) =>
  act(async () => {
    Array.from(document.querySelectorAll("button"))
      .find((b) => b.textContent === name)!
      .click();
  });
const body = () => document.body.textContent;
const product = { variantId: "v", name: "Livro", available: 3, sku: "sku" };
function result(req: ConversionPreviewRequest): ConversionPreviewResult {
  const items = [{ ...product, quantity: req.quantity, priceCents: 2000 }];
  if (req.acceptedOffer) items.push({ ...product, variantId: "pen", name: "Caneta", quantity: 1, priceCents: 500 });
  return {
    products: [product],
    items,
    totalCents: req.quantity * 2000 + (req.acceptedOffer ? 500 : 0),
    view: {
      strategy: req.policy.strategy,
      action: req.acceptedOffer
        ? undefined
        : {
            kind: "complement",
            offerId: "offer",
            revision: "0",
            productId: "pen",
            name: "Caneta",
            priceCents: 500,
          },
    },
  };
}
async function setup(
  handler: (req: ConversionPreviewRequest) => Promise<ConversionPreviewResult> = async (req) => result(req)
) {
  const simulate = vi.fn(handler);
  await mount(<ConversionPreview value={value} initialChannel="storefront" simulate={simulate} />);
  await click("Abrir prévia");
  return simulate;
}
it("T30-C43-storefront uses draft and recalculates quantity", async () => {
  const simulate = await setup();
  expect(simulate.mock.calls[0]?.[0]).toEqual({
    channel: "storefront",
    quantity: 1,
    policy: value.storefront,
  });
  expect(body()).toContain("Livro");
  await click("+");
  expect(body()).toContain("40,00");
});
it("T30-C44-conversation uses its own strategy", async () => {
  const simulate = await setup();
  await click("Simular WhatsApp");
  expect(simulate.mock.calls[1]?.[0].policy).toEqual(value.whatsapp);
  expect(body()).toContain("Conversa simulada");
});
it("T30-C46-acceptance updates conversation summary", async () => {
  const simulate = await setup();
  await click("Simular WhatsApp");
  await click("Adicionar");
  expect(simulate.mock.calls[2]?.[0].acceptedOffer).toBe("offer");
  expect(body()).toContain("25,00");
  expect(body()).toContain("1 × Caneta");
});
it("T30-C72-empty store", async () => {
  await setup(async () => ({ products: [], items: [], totalCents: 0 }));
  expect(body()).toContain("produto disponível");
});
it("T30-C73-late response cannot replace conversation", async () => {
  let release!: () => void;
  await setup((req) =>
    req.channel === "storefront"
      ? new Promise((resolve) => {
          release = () => resolve({ ...result(req), items: [] });
        })
      : Promise.resolve(result(req))
  );
  expect(body()).toContain("Carregando");
  await click("Simular WhatsApp");
  await act(async () => release());
  expect(body()).toContain("1 × Livro");
});
it("T30-C74-retry without publishing", async () => {
  let fail = true;
  await setup(async (req) => {
    if (fail) throw Error();
    return result(req);
  });
  fail = false;
  await click("Tentar novamente");
  expect(body()).toContain("1 × Livro");
});

it("cart shows the variant image and keeps price and quantity controls on load failure", async () => {
  const imageUrl = "https://example.test/book.png";
  await setup(async request => {
    const preview = result(request);
    return { ...preview, items: preview.items.map(item => ({ ...item, imageUrl })) };
  });
  const image = document.querySelector<HTMLImageElement>(".preview-cart img")!;
  expect(image.src).toBe(imageUrl);
  await act(async () => { image.dispatchEvent(new Event("error")); });
  expect(document.querySelector(".preview-cart img")).toBeNull();
  expect(document.querySelector(".preview-cart svg")).not.toBeNull();
  await click("+");
  expect(body()).toContain("40,00");
});

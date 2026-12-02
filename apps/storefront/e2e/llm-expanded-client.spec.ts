import { expect, test, type Page } from "@playwright/test";

async function prepare(page: Page, supportFails = false) {
  const messages: any[] = [], support: any[] = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://127.0.0.1:5203") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/support/faq/public")) return route.fulfill({ json: { faqItems: [{ id: "shipping", question: "Prazo de entrega", answer: "Resposta antiga local" }] } });
    if (url.pathname.endsWith("/support/chat/public")) {
      support.push(route.request().postDataJSON());
      return route.fulfill(supportFails ? { status: 503, json: { error: "controlled_unavailable" } }
        : { json: { reply: "Consulte a cotação atual do pedido." } });
    }
    if (url.pathname.endsWith("/conversations") || url.pathname.endsWith("/storefront-conversations")) return route.fulfill({ json: {
      conversation_id: "native-client", conversation_token: `${Buffer.from(JSON.stringify({ origin: url.origin, expiresAt: Date.now() / 1000 + 3600 })).toString("base64url")}.fixture`,
    } });
    if (url.pathname.endsWith("/messages") && route.request().method() === "POST") {
      messages.push(route.request().postDataJSON());
      return route.fulfill({ json: { conversation_id: "native-client", message: "Confira as informações atuais.", blocks: [], suggested_next: [] } });
    }
    if (url.pathname.endsWith("/content") || url.pathname.endsWith("/share")) return route.fulfill({ json: {
      merchantId: "voice-qa", productId: "product-native", blocks: [], faqs: [], testimonials: [], videos: [],
      purchase: { productName: "Produto com volumes", description: "Produto para comparar volumes", defaultVariantId: "volume-50", priceReais: 50, currency: "BRL",
        variants: [{ id: "volume-50", attributes: { Volume: "50 ml" }, available: true, priceReais: 50, currency: "BRL", lowStock: false },
          { id: "volume-100", attributes: { Volume: "100 ml" }, available: true, priceReais: 80, currency: "BRL", lowStock: false }], images: [], optionGroups: [] },
    } });
    return route.fulfill({ json: { items: [], categories: [], enabled: false } });
  });
  return { messages, support };
}

async function enterWithPresentedDefault(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Por chat", exact: false }).click();
  await expect(page.getByRole("textbox", { name: "Mensagem", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Mensagem", exact: true }).fill("Preparar consulta");
  await expect(page.locator("form[data-aacp-composer-frame]").getByRole("button", { name: "Enviar mensagem", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Mensagem", exact: true }).fill("");
  // Controlled catalog setup; the interaction under test uses the real detail,
  // close, composer and native add controls, never a substituted submit closure.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("aacp:open-product-content", { detail: { productId: "product-native" } })));
  await expect(page.locator("[data-aacp-rich-product-experience]")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Produto com volumes", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fechar produto e voltar ao chat", exact: true }).click();
  await expect(page.locator("[data-aacp-rich-product-experience]")).toHaveCount(0);
  await expect(page.locator("[data-aacp-chat-content]")).toHaveJSProperty("inert", false);
  await expect(page.getByRole("button", { name: "Adicionar ao carrinho", exact: true })).toBeVisible();
}

test("expanded client gestures preserve comparisons and negation after a native default variant was presented", async ({ page }) => {
  const calls = await prepare(page); await enterWithPresentedDefault(page);
  const input = page.getByRole("textbox", { name: "Mensagem", exact: true });
  for (const text of ["O de 100 ml é mais caro que o de 50 ml?", "Não adicione esse produto"]) {
    await expect(input).toBeEnabled(); await input.fill(text);
    const submit = page.locator("form[data-aacp-composer-frame]").getByRole("button", { name: "Enviar mensagem", exact: true });
    await expect(submit).toBeEnabled(); await submit.click();
    await expect.poll(() => calls.messages.at(-1)?.user_message).toBe(text);
    expect(calls.messages.at(-1).variant_id).toBeUndefined();
    expect(calls.messages.at(-1).merchant_id).toBe("voice-qa");
  }
  expect(calls.messages).toHaveLength(2);
});

test("expanded client gestures retain the explicit native variant ID", async ({ page }) => {
  const calls = await prepare(page); await enterWithPresentedDefault(page);
  await page.getByRole("button", { name: "Adicionar ao carrinho", exact: true }).click();
  await expect.poll(() => calls.messages.length).toBe(1);
  expect(calls.messages[0].user_message).toBe("Adicionar produto ao carrinho [variantId:volume-50]");
});

test("expanded client legacy support hook reports unknown outcome after an actual failed HTTP submission", async ({ page }) => {
  const calls = await prepare(page, true); await page.goto("/?legacy-support=1");
  await page.getByRole("textbox", { name: "Pergunta de suporte" }).fill("Preciso consultar meu pedido");
  await page.getByRole("button", { name: "Enviar suporte", exact: true }).click();
  await expect(page.getByText("Não consegui confirmar o envio ou o encaminhamento agora. Consulte o atendimento antes de tentar novamente.", { exact: true })).toBeVisible();
  expect(calls.support).toHaveLength(1);
  expect(await page.evaluate(() => sessionStorage.getItem("zyon_support_ticket"))).toBeNull();
});

test("expanded client legacy FAQ click uses the current backend reply", async ({ page }) => {
  const calls = await prepare(page); await page.goto("/?legacy-support=1");
  await page.getByRole("button", { name: "Prazo de entrega", exact: true }).click();
  await expect(page.getByText("Consulte a cotação atual do pedido.", { exact: true })).toBeVisible();
  expect(calls.support).toHaveLength(1); expect(calls.support[0].message).toBe("Prazo de entrega");
  await expect(page.getByText("Resposta antiga local", { exact: true })).toHaveCount(0);
});

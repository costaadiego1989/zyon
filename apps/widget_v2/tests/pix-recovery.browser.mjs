// Run after build:app. No request leaves Chrome, including provider assets and analytics.
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";

const origin = "https://widget.test";
const main = await readFile(new URL("../dist/index.html", import.meta.url));
const folder = new URL("../dist/assets/", import.meta.url);
const assets = new Map();
for (const name of await readdir(folder)) {
  if (/\.(js|css)$/.test(name)) assets.set("/assets/" + name, await readFile(new URL(name, folder)));
}
const code = "SIMULACAO-LOCAL-SEM-VALOR-".repeat(4);
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function scenario(name, { width = 375, language = "pt-BR", ttl, conflict = false, recovered = false, card = false } = {}, test) {
  const page = await browser.newPage({ viewport: { width, height: 812 }, serviceWorkers: "block" });
  page.setDefaultTimeout(6000);
  const errors = [], creates = [], edits = [], calls = [];
  const result = { intent_id: "teste-1", status: "pending" };
  const exp = {
    items: [{ sku: "item", name: "Item local", quantity: 1, unit_price: 4 }],
    totals: { subtotal: 4, discount: 0, service_fee: 0, total: 4, total_to_pay: 4 },
    brand: { name: "Loja local" }, agent: { language }, rules: {}, stage: "payment",
    buyer: { name: "Cliente Local", email: "buyer@example.test", phone: "11999990000", cpf: "00000000191" },
    paymentMethods: { pix: true, card: true, boleto: false, providers: { pix: "mercadopago", card: "stripe" } },
  };
  page.on("pageerror", e => errors.push(e.message));
  if (card) await page.addInitScript(() => {
    window.stage = "requires_payment_method";
    window.submissions = [];
    const field = { on() {}, off() {}, mount() {}, destroy() {}, update() {} };
    window.Stripe = () => ({
      elements: () => ({ create: () => field, getElement: () => field, update() {} }),
      createToken() {}, createPaymentMethod() {}, handleCardAction() {},
      retrievePaymentIntent: async () => ({ paymentIntent: { status: window.stage } }),
      confirmCardPayment: async (...args) => {
        window.submissions.push(args.length);
        window.stage = "processing";
        return { paymentIntent: { status: window.stage } };
      },
    });
  });
  await page.clock.install();
  const now = await page.evaluate(() => Math.floor(Date.now() / 1000));
  const expiry = ttl === undefined ? undefined : now + ttl;
  await page.routeWebSocket("**/*", () => {});
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url()), path = url.pathname;
    if (url.origin === origin && path === "/") return route.fulfill({ body: main, contentType: "text/html" });
    if (url.origin === origin && assets.has(path)) return route.fulfill({
      body: assets.get(path), contentType: path.endsWith(".js") ? "application/javascript" : "text/css",
    });
    if (!path.includes("embed/") && !path.includes("checkout-settings")) return route.abort();
    let json = {};
    if (request.method() !== "OPTIONS") {
      calls.push(path);
      if (path.endsWith("/embed/start")) json = { session_id: "local123", conversation_id: "local-conv", experience: exp };
      if (path.endsWith("/embed/chat")) json = {
        message: "Simulação local", blocks: card ? [{ type: "payment_methods" }] : [{ type: "pix_payment", data: {
          pix_code: code, amount_cents: 400, intent_id: "teste-1", expires_at_unix: expiry,
        } }], stage: "payment_pending", experience: exp,
      };
      if (path.endsWith("/stripe/confirm")) json = { status: "approved", intent_id: "teste-1" };
      if (path.endsWith("/status")) {
        if (result.offline) return route.abort();
        json = path.endsWith("/teste-2/status") ? { intent_id: "teste-2", status: "pending" } : { ...result };
      }
      if (path.endsWith("/embed/checkout/edit")) {
        edits.push(request.postDataJSON());
        if (conflict) return route.fulfill({ status: 409, json: { message: "payment_conflict" } });
        json = { experience: exp, revision: 7 };
      }
      if (path.endsWith("/embed/payment/intents") && request.method() === "POST") {
        creates.push(request.postDataJSON());
        json = card ? { id: "teste-1", method: "card", status: "requires_action", amountCents: 400,
          buyerFacing: { clientSecret: "mock-local", stripePublishableKey: "pk_test_mock" } } : { id: "teste-2", method: "pix", status: "requires_action", amountCents: 400,
          buyerFacing: { qrCodeCopyPaste: "SECOND", quoteExpiresAt: new Date((now + 600) * 1000).toISOString() } };
      }
    }
    return route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS" } });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const tick = async (ms = 3500) => {
    await page.clock.fastForward(ms);
    await page.waitForTimeout(180);
  };
  try {
    await page.goto(origin + "/?embedToken=simulacao&merchantId=offline&channel=chat&apiBaseUrl=" + encodeURIComponent(origin));
    const input = page.locator("textarea:visible, input[type=text]:visible, input:not([type]):visible").first();
    await input.fill("Pagar");
    await input.press("Enter");
    await tick(1600);
    if (card) await page.getByRole("button", { name: /Cartão de crédito/ }).first().click();
    await page.locator(".checkout-payment-panel").last().waitFor();
    await page.waitForTimeout(200);
    await test({ page, button, result, creates, edits, calls, tick });
    assert.equal(creates.length, recovered || card ? 1 : 0);
    assert.deepEqual(errors, []);
    assert.ok(!/payment_failed|payment_conflict/.test(await page.locator("body").innerText()));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    console.log("OK", name);
  } catch (e) {
    console.log(name, calls.slice(-9), errors, (await page.locator("body").innerText()).slice(-500));
    throw e;
  } finally {
    await page.close();
  }
}

try {
  await scenario("card method, explicit authentication, processing and server confirmation", { card: true },
    async ({ page, button, calls }) => {
      await page.getByText("Preencha os dados do cartão.", { exact: true }).waitFor();
      await page.evaluate(() => { window.stage = "requires_action"; });
      await page.locator(".checkout-payment-panel__stripe-form button").click();
      await button("Autorizar no banco").waitFor();
      assert.deepEqual(await page.evaluate(() => window.submissions), []);
      await button("Autorizar no banco").evaluate(b => { b.click(); b.click(); });
      await page.getByText(/Pagamento em processamento/).waitFor();
      await button("Verificar pagamento").click();
      assert.deepEqual(await page.evaluate(() => window.submissions), [1]);
      assert.equal(calls.filter(p => p.endsWith("/stripe/confirm")).length, 0);
      await page.evaluate(() => { window.stage = "succeeded"; });
      await button("Verificar pagamento").click();
      await page.getByText(/Pagamento confirmado|Pagamento aprovado|Pedido confirmado/i).first().waitFor();
      assert.equal(calls.filter(p => p.endsWith("/stripe/confirm")).length, 1);
      assert.deepEqual(await page.evaluate(() => window.submissions), [1]);
    });
  await scenario("manual copy and confirmed copy without expiry", {}, async ({ page, button }) => {
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("denied"); } } });
      document.execCommand = () => false;
    });
    await button("Copiar código").click();
    const field = page.getByLabel("Código Pix completo");
    assert.equal(await field.inputValue(), code);
    await field.focus();
    assert.equal(await field.evaluate(n => n.selectionEnd - n.selectionStart), code.length);
    assert.equal(await button("Código copiado").count(), 0);
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
    await button("Copiar código").click();
    await button("Código copiado").waitFor();
    assert.equal(await page.evaluate(() => window.copied), code);
  });
  await scenario("expiry while open, double click and one replacement", { width: 1440, ttl: 60, recovered: true },
    async ({ page, button, result, edits, creates, tick }) => {
      await button("Copiar código").waitFor();
      await tick(65000);
      assert.equal(await button("Copiar código").count(), 0);
      assert.equal(await button("Gerar novo Pix").count(), 0);
      Object.assign(result, { status: "failed", pix_recovery: "expired" });
      await button("Verificar pagamento").click();
      await page.getByText("Este Pix expirou.").waitFor();
      await button("Gerar novo Pix").evaluate(b => { b.click(); b.click(); });
      await page.getByText(/SECOND/).waitFor();
      assert.equal(edits.length, 1);
      assert.equal(edits[0].retry_intent_id, "teste-1");
      assert.equal(edits[0].section, "payment");
      assert.equal(creates[0].idempotency_key, "pay_local123_pix_7");
      assert.equal(await button("Copiar código").count(), 1);
      assert.equal(await page.locator("time").count(), 1);
    });
  await scenario("expired on arrival, paused polling and late approval", { ttl: -1 },
    async ({ page, button, result, tick, calls }) => {
      assert.equal(await button("Copiar código").count(), 0);
      await tick(86410000);
      result.status = "approved";
      await button("Verificar pagamento").click();
      await page.getByText(/Pagamento confirmado|Pagamento aprovado|Pedido confirmado/i).first().waitFor();
      const count = calls.filter(path => path.endsWith("/status")).length;
      await tick();
      assert.equal(calls.filter(path => path.endsWith("/status")).length, count);
      assert.equal(calls.filter(path => path.endsWith("/embed/start")).length, 1);
    });
  await scenario("offline, wrong intent and unclassified failure", { language: "en-US" },
    async ({ page, button, result, tick }) => {
      await button("Copy code").waitFor();
      result.offline = true;
      await tick();
      await button("Check payment").waitFor();
      Object.assign(result, { offline: false, status: "failed", pix_recovery: "expired", intent_id: "other" });
      await tick();
      assert.equal(await button("Generate a new Pix").count(), 0);
      Object.assign(result, { intent_id: "teste-1", amount_cents: 999 });
      await tick();
      assert.equal(await button("Generate a new Pix").count(), 0);
      assert.equal(await page.getByRole("button", { name: /Trocar para/ }).count(), 0);
      Object.assign(result, { amount_cents: 400, pix_recovery: undefined });
      await tick();
      await button("Check payment").waitFor();
      assert.equal(await button("Copy code").count(), 0);
      assert.equal(await button("Generate a new Pix").count(), 0);
    });
  await scenario("marketplace capture alone does not confirm an order", { width: 1440 },
    async ({ page, button, result, tick }) => {
      Object.assign(result, { status: "approved", checkout_status: "pending" });
      await tick();
      await button("Verificar pagamento").waitFor();
      assert.equal(await button("Gerar novo Pix").count(), 0);
      assert.equal(await page.getByText(/Pagamento confirmado|Pedido confirmado/i).count(), 0);
      result.checkout_status = "completed";
      await tick();
      await page.getByText(/Pagamento confirmado|Pagamento aprovado|Pedido confirmado/i).first().waitFor();
    });
  await scenario("cancelled, another tab already paying", { language: "es-ES", conflict: true },
    async ({ page, button, result, tick, edits }) => {
      Object.assign(result, { status: "cancelled", pix_recovery: "cancelled" });
      await tick();
      await page.getByText("Este Pix fue cancelado.").waitFor();
      await button("Generar otro Pix").click();
      await page.getByText(/No se pudo reanudar el pedido/).waitFor();
      assert.equal(edits.length, 1);
    });
} finally {
  await browser.close();
}

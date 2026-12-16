import { test, expect } from "./dashboard-local";
import type { Page } from "@playwright/test";

async function capture(page: Page, name: string) {
  if (!process.env.DASHBOARD_CAPTURES) return;
  const viewport = page.viewportSize();
  const full = await page.evaluate(
    () => document.querySelector("main")?.scrollHeight ?? 0
  );
  if (
    viewport &&
    full > viewport.height &&
    !(await page.getByRole("dialog").count())
  ) {
    await page.setViewportSize({
      ...viewport,
      height: Math.min(full + 4, 3600),
    });
  }
  await page.screenshot({
    path: process.env.DASHBOARD_CAPTURES + "/" + name + ".png",
    animations: "disabled",
    style: "[data-testid=baseline] { display: none !important; }",
    fullPage: true,
  });
  if (viewport) await page.setViewportSize(viewport);
}

test("WhatsApp guides the first connection, waits for confirmation and distinguishes pause from disconnect", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let config = { status: "disconnected", enabled: false, whatsappNumber: "" };
  const writes: string[] = [];
  await page.addInitScript(() => {
    Object.assign(window, { FB: { init() {}, login() {} } });
  });
  await page.route("**/merchants/alpha/whatsapp/**", async (route) => {
    const req = route.request();
    const action = new URL(req.url()).pathname
      .split("/whatsapp/")[1]
      .split("?")[0];
    if (req.method() === "POST") writes.push(action);
    if (action === "onboarding")
      return route.fulfill({
        json: { configured: true, appId: "123456", configId: "112233" },
      });
    if (action === "usage")
      return route.fulfill({
        json: { processing: { recentFailed: 0, recentPending: 0 } },
      });
    if (action === "toggle") config.enabled = req.postDataJSON().enabled;
    return route.fulfill({ json: config });
  });
  await page.goto("/e2e/dashboard.html?whatsapp#whatsapp-seller");
  const start = page.getByRole("button", {
    name: "Conectar WhatsApp pela Meta",
  });
  await expect(start).toBeEnabled();
  await capture(page, "whatsapp-inicio");
  await start.click();
  await expect(page.getByText("Continue na janela da Meta")).toBeVisible();
  await page.getByText("A janela não abriu?").click();
  await capture(page, "whatsapp-janela");
  await expect(page.getByText(/Permita pop-ups/)).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(start).toBeEnabled();
  expect(writes).toEqual([]);
  config = {
    status: "pending_verification",
    enabled: false,
    whatsappNumber: "5511000000000",
  };
  await page.reload();
  await expect(page.getByText("Confirmando a conexão")).toBeVisible();
  await expect(start).toHaveCount(0);
  await capture(page, "whatsapp-pendente");
  config.status = "active";
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(page.getByText("Atendimento pausado")).toBeVisible();
  await expect(page.locator('a[href^="https://wa.me/"]')).toHaveCount(0);
  await capture(page, "whatsapp-pausado");
  await page.getByRole("button", { name: "Habilitar canal" }).click();
  await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Abrir conversa de teste" })
  ).toHaveAttribute("href", "https://wa.me/5511000000000");
  await expect(page.locator(".wa-connect__qr")).toHaveCount(1);
  await capture(page, "whatsapp-ativo");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "whatsapp-ativo-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Desconectar da loja" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancelar" })
    .click();
  await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  expect(writes).toEqual(["refresh", "toggle"]);
  expect(errors).toEqual([]);
});

test("WhatsApp can retry loading Meta from the onboarding step without reloading the page", async ({
  page,
}) => {
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({
      json: { configured: true, appId: "123456", configId: "112233" },
    })
  );
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({ json: { enabled: false, status: "disconnected" } })
  );
  await page.goto("/e2e/dashboard.html?signup");
  await expect(page.getByText("A janela da Meta não carregou")).toBeVisible();
  await page.evaluate(
    () => Object.assign(window, { FB: { init() {} } }) && true
  );
  await page.getByRole("button", { name: "Tentar carregar a Meta" }).click();
  await expect(
    page.getByRole("button", { name: "Conectar WhatsApp pela Meta" })
  ).toBeEnabled();
});

for (const [strategy, action] of [
  ["offer_coupon", "Criar cupom"],
  ["advanced_rule", "Criar regra avançada"],
]) {
  test(
    "Checkout opens stacked side panels and restores the previous action for " +
      strategy,
    async ({ page }) => {
      await page.goto("/e2e/dashboard.html?recovery");
      const dialogs = page.locator('[role="dialog"]');
      await page.locator('input[value="' + strategy + '"]').click();
      const trigger = page.getByRole("button", { name: action });
      await trigger.click();
      await expect(dialogs).toHaveCount(3);
      for (const dialog of await dialogs.all()) {
        await expect(dialog).toHaveClass(/ui-dialog--drawer/);
        await expect
          .poll(() =>
            dialog.evaluate((el) =>
              Math.abs(innerWidth - el.getBoundingClientRect().right)
            )
          )
          .toBeLessThanOrEqual(1);
      }
      await capture(page, strategy);
      await page.keyboard.press("Escape");
      await expect(dialogs).toHaveCount(2);
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialogs).toHaveCount(1);
    }
  );
}

test("Campaign copy aligns with its header", async ({ page }) => {
  await page.goto("/e2e/dashboard.html?campaign");
  await expect(page.getByText("Nova campanha")).toBeVisible();
  const lefts = await page
    .locator(
      ".ui-dialog__heading, .marketing-billing-notice h3, .marketing-billing-notice p"
    )
    .evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().left));
  expect(lefts.length).toBeGreaterThanOrEqual(4);
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  await capture(page, "campanha");
});

test("Conversations line up with both edges and populated rows retain left alignment", async ({
  page,
}) => {
  await page.route("**/conversations?**", (r) =>
    r.fulfill({
      json: {
        total: 2,
        items: [
          {
            channel: "site",
            id: "first",
            mode: "ai",
            preview: "Produto adicionado ao carrinho.",
            updatedAt: "2026-12-10T18:00:00Z",
          },
          {
            channel: "whatsapp",
            id: "second",
            contactName: "Clara Ramos",
            assignedUserId: "other",
            mode: "human",
            preview: "Qual é o prazo de entrega para o meu endereço?",
            updatedAt: "2026-12-09T15:00:00Z",
          },
        ],
      },
    })
  );
  await page.goto("/e2e/dashboard.html?conversations");
  await expect(page.locator(".marketing-thread")).toHaveCount(2);
  for (const width of [320, 390, 768, 1024, 1366, 1582, 1920]) {
    await page.setViewportSize({ width, height: 840 });
    const positions = await page.evaluate(() => {
      const rect = (sel: string) =>
        document.querySelector(sel)!.getBoundingClientRect();
      const bar = rect(".filter-toolbar");
      const first = rect(".filter-toolbar .tab-bar__tab");
      const icon = rect(".filter-toolbar .tab-bar__icon");
      return {
        start: Math.abs((icon.width ? icon.left : first.left) - bar.left),
        end: Math.abs(rect("input[type=search]").right - bar.right),
        preview: Math.abs(
          rect(".marketing-thread strong").left -
            rect(".marketing-thread-preview").left
        ),
        align: getComputedStyle(document.querySelector(".marketing-thread")!)
          .textAlign,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect.soft(positions.start, String(width)).toBeLessThanOrEqual(1);
    expect.soft(positions.end, String(width)).toBeLessThanOrEqual(1);
    expect.soft(positions.preview).toBeLessThanOrEqual(1);
    expect.soft(positions.align).toBe("left");
    expect.soft(positions.overflow).toBeLessThanOrEqual(1);
    if (width === 390 || width === 1366)
      await capture(page, "conversas-" + width);
  }
});

test("Knowledge and WhatsApp keep primary actions visible at small widths", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, { FB: { init() {} } });
  });
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({ json: { configured: true, appId: "123", configId: "321" } })
  );
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({ json: { enabled: false, status: "disconnected" } })
  );
  await page.route("**/merchants/alpha/whatsapp/usage?*", (r) =>
    r.fulfill({ json: { processing: { recentFailed: 0, recentPending: 0 } } })
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const view of ["knowledge", "whatsapp"]) {
    await page.goto(
      "/e2e/dashboard.html?" +
        view +
        (view === "whatsapp" ? "#whatsapp-seller" : "")
    );
    if (view === "knowledge")
      await page.getByRole("tab", { name: "Status" }).click();
    const action = page.getByRole("button", {
      name:
        view === "knowledge"
          ? "Testar pergunta"
          : "Conectar WhatsApp pela Meta",
    });
    await expect(action).toBeVisible();
    for (const width of [320, 390, 768, 1024, 1366, 1582, 1920]) {
      await page.setViewportSize({ width, height: 840 });
      await expect(action).toBeInViewport({ ratio: 1 });
      expect
        .soft(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth
          ),
          view + " " + width
        )
        .toBeLessThanOrEqual(1);
      if (width === 390 || width === 1366)
        await capture(page, view + "-" + width);
    }
  }
  expect(errors).toEqual([]);
});

async function screenSizes(page: Page, name: string) {
  for (const width of [320, 390, 768, 1024, 1366, 1582, 1920]) {
    await page.setViewportSize({ width, height: 844 });
    if (name === "cadastro")
      await expect(
        page.getByRole("button", { name: "Conectar WhatsApp pela Meta" })
      ).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth
    );
    expect.soft(overflow, name + " " + width).toBeLessThanOrEqual(1);
    if (width === 390 || width === 1366)
      await capture(page, name + "-" + width);
  }
}

test("Onboarding distinguishes skipping WhatsApp, waiting for Meta and a connected store", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("onb_draft_alpha", JSON.stringify({ step: 5 }));
    Object.assign(window, { FB: { init() {}, login() {} } });
  });
  let active = false;
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({ json: { configured: true, appId: "123", configId: "321" } })
  );
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({
      json: active
        ? { enabled: true, status: "active", whatsappNumber: "5511000000000" }
        : { enabled: false, status: "disconnected" },
    })
  );
  let completed = 0;
  await page.route("**/onboarding/steps/whatsapp/complete", (r) => {
    completed++;
    return r.fulfill({ json: { completed: false } });
  });
  await page.goto("/e2e/dashboard.html?wizard");
  const start = page.getByRole("button", {
    name: "Conectar WhatsApp pela Meta",
  });
  const skip = page.getByRole("button", {
    name: "Configurar depois",
    exact: true,
  });
  await expect(start).toBeEnabled();
  await expect(skip).toBeEnabled();
  await screenSizes(page, "cadastro");
  await start.click();
  await expect(
    page.getByRole("button", { name: "Aguardando a Meta…" })
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Voltar", exact: true })
  ).toBeDisabled();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(skip).toBeEnabled();
  await skip.click();
  await expect(page.locator(".onb-stage-title")).toHaveText(
    "Automação de vendas"
  );
  expect(completed).toBe(1);
  active = true;
  await page.reload();
  await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continuar para automação" })
  ).toBeEnabled();
  await expect(page.getByText("Desconectar da loja")).toHaveCount(0);
  await capture(page, "cadastro-ativo");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "cadastro-ativo-mobile");
  await page.getByRole("button", { name: "Continuar para automação" }).click();
  await expect(page.locator(".onb-stage-title")).toHaveText(
    "Automação de vendas"
  );
  expect(completed).toBe(2);
});

test("WhatsApp catalog, orders, costs and queue work through desktop tabs and mobile navigation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const date = "2026-12-12T15:00:00Z";
  const order = {
    id: "order-12",
    external_order_id: "REF123",
    paid_at: date,
    total: 15250,
    currency: "BRL",
    tracking_code: "TESTE123",
  };
  const costs: string[] = [];
  const tickets = ["waiting_human", "human"].map((mode, index) => ({
    id: "ticket-" + index,
    status: index ? "in_progress" : "open",
    createdAt: date,
    updatedAt: date,
    buyerMessage: index
      ? "Quero confirmar a entrega do pedido."
      : "Preciso de ajuda para escolher o tamanho.",
    binding: {
      id: "link-" + index,
      ticketId: "ticket-" + index,
      mode,
      epoch: 1,
      assignedOperatorId: index ? "user" : null,
    },
  }));
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({
      json: {
        enabled: true,
        status: "active",
        whatsappNumber: "5511000000000",
      },
    })
  );
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({ json: { configured: true } })
  );
  await page.route("**/dashboard/post-sale/templates", (r) =>
    r.fulfill({
      json: {
        templates: [
          {
            channel: "whatsapp",
            type: "order_confirmation",
            metaStatus: "approved",
            body: "Oi, {{buyerName}}! Seu pedido especial está confirmado. Vamos avisar quando sair para entrega.",
            metaRevision: 2,
          },
          {
            channel: "whatsapp",
            type: "order_shipped",
            metaStatus: "rejected",
            metaRejectionReason: " NONE ",
            body: "Olá, {{buyerName}}! Seu pedido saiu para entrega.",
            metaRevision: 1,
          },
          {
            channel: "whatsapp",
            type: "order_delivered",
            metaStatus: "submitted",
            body: "Seu produto foi entregue.",
            metaRevision: 1,
          },
        ],
      },
    })
  );
  await page.route("**/orders/order-12", (r) => r.fulfill({ json: order }));
  await page.route("**/merchants/alpha/whatsapp/usage?*", (r) => {
    const period = new URL(r.request().url()).searchParams.get("period") ?? "";
    costs.push(period);
    return r.fulfill({
      json: {
        connection: period === "30d" ? "unavailable" : "connected",
        period: { from: "2026-12-01T03:00:00Z", to: date },
        fetchedAt: date,
        currency: "BRL",
        messages: { available: true, sent: 38, delivered: 36 },
        pricing: {
          available: true,
          cost: 3.75,
          categories: [
            {
              category: "SERVICE",
              pricingType: "FREE_CUSTOMER_SERVICE",
              volume: 30,
              cost: 0,
            },
            {
              category: "MARKETING",
              pricingType: "REGULAR",
              volume: 6,
              cost: 3.75,
            },
          ],
        },
        processing: {
          received: 26,
          processed: 26,
          pending: 0,
          failed: 0,
          recentFailed: 0,
          recentPending: 0,
        },
        managerUrl: "https://business.facebook.com/",
      },
    });
  });
  await page.route("**/support/whatsapp/conversations/context", (r) =>
    r.fulfill({
      json: { user_id: "user", merchant_id: "alpha", role: "OWNER" },
    })
  );
  await page.route("**/support/whatsapp/conversations?*", (r) =>
    r.fulfill({ json: { data: tickets, next_cursor: null, has_more: false } })
  );
  await page.route("**/support/whatsapp/conversations/ticket-0*", (r) =>
    r.fulfill({
      json: {
        ticket: tickets[0],
        binding: {
          ...tickets[0].binding,
          configId: "config",
          whatsappSessionId: "session",
        },
        channel: {
          id: "config",
          provider: "META_CLOUD",
          enabled: true,
          status: "ACTIVE",
        },
        messages: [
          {
            id: "item",
            ticketId: "ticket-0",
            senderType: "buyer",
            content: "Quero falar com a equipe",
            createdAt: date,
          },
        ],
        next_cursor: null,
        has_more: false,
      },
    })
  );
  await page.goto("/e2e/dashboard.html?whatsapp#whatsapp-seller");
  await page.getByRole("tab", { name: "Modelos de mensagem" }).click();
  await expect(page.getByText("Ver recusados")).toBeVisible();
  await screenSizes(page, "modelos");
  await page.getByText("Ver recusados").click();
  await expect(page.locator(".whatsapp-template-row")).toHaveCount(1);
  await page.getByText("Ler mensagem").click();
  await expect(page.locator(".wa-templates-preview p")).toBeVisible();
  await page.getByRole("button", { name: /Revisar texto/ }).click();
  await expect(page.getByRole("dialog")).toHaveClass(/ui-dialog--drawer/);
  await expect(
    page.getByRole("dialog").getByLabel("Mensagem para aprovação")
  ).toHaveValue(/saiu para entrega/);
  await expect(page.getByRole("dialog")).toHaveAccessibleName("Editar modelo · Pedido enviado");
  const tone = await page.locator(".message-ai-tools select").boundingBox();
  const generate = await page.locator(".message-ai-tools button").boundingBox();
  expect(tone!.height).toBe(generate!.height);
  expect(tone!.y).toBe(generate!.y);
  await expect(page.getByRole("dialog")).not.toContainText(/Motivo informado|\bnone\b/i);
  await capture(page, "editar-modelo");
  await page.keyboard.press("Escape");
  await page.getByLabel("Estado dos modelos").selectOption("all");
  await page
    .getByPlaceholder("Buscar por modelo ou conteúdo")
    .fill("pedido especial");
  await expect(page.locator(".whatsapp-template-row")).toHaveCount(1);
  await page.getByRole("tab", { name: "Pedidos no WhatsApp" }).click();
  const orderId = page.getByLabel("ID interno do pedido");
  const lookup = page.getByRole("button", { name: "Consultar pedido" });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    await expect(orderId).toBeVisible();
    const field = (await orderId.boundingBox())!;
    const button = (await lookup.boundingBox())!;
    expect(field.height).toBe(button.height);
    if (width === 1280) expect(field.y).toBe(button.y);
    else expect(field.width).toBe(button.width);
    await capture(page, "consulta-" + width);
  }
  await orderId.fill("order-12");
  await page.getByRole("button", { name: "Consultar pedido" }).click();
  await expect(page.getByText("Rastreio TESTE123")).toBeVisible();
  await screenSizes(page, "pedidos");
  await page.setViewportSize({ width: 390, height: 844 });
  const sections = page.getByLabel("Seção do WhatsApp");
  await sections.selectOption("usage");
  await expect(page.getByText("Mensagens enviadas")).toBeVisible();
  await screenSizes(page, "consumo");
  await page.getByLabel("Período", { exact: true }).selectOption("30d");
  await expect(page.getByRole("button", { name: "Ver conexão" })).toBeVisible();
  expect(costs).toContain("30d");
  await expect(page.getByText("Mensagens enviadas")).toHaveCount(0);
  await page.getByRole("button", { name: "Ver conexão" }).click();
  await page.getByRole("button", { name: "Abrir fila de atendimento" }).click();
  const rows = page.locator(".whatsapp-conversations__list > li");
  await expect(rows).toHaveCount(2);
  await screenSizes(page, "fila");
  await page.getByRole("button", { name: /Comigo/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Com você");
  await page.getByRole("button", { name: /Aguardando 1/ }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole("button", { name: "Abrir conversa" }).click();
  await expect(page.getByText("Quero falar com a equipe")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveClass(/ui-dialog--drawer/);
  await expect(page.getByLabel("Sua resposta")).toBeDisabled();
  await capture(page, "fila-atendimento");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Assumir atendimento" })
  ).toBeInViewport();
  await capture(page, "fila-atendimento-mobile");
  expect(errors).toEqual([]);
});

test("A lost confirmation is resolved by checking the store, without sending a second authorization", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      FB: {
        init() {},
        login(done: (r: unknown) => void) {
          window.dispatchEvent(
            new MessageEvent("message", {
              origin: "https://www.facebook.com",
              data: {
                type: "WA_EMBEDDED_SIGNUP",
                event: "FINISH",
                data: { waba_id: "12345", phone_number_id: "23456" },
              },
            })
          );
          done({ authResponse: { code: "local-only" } });
        },
      },
    });
  });
  let active = false;
  let connects = 0;
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({ json: { configured: true, appId: "123", configId: "321" } })
  );
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({
      json: active
        ? { enabled: true, status: "active", whatsappNumber: "5511000000000" }
        : { enabled: false, status: "disconnected" },
    })
  );
  await page.route("**/merchants/alpha/whatsapp/meta/connect", (r) => {
    connects++;
    active = true;
    return r.fulfill({ status: 504, json: {} });
  });
  await page.goto("/e2e/dashboard.html?whatsapp#whatsapp-seller");
  const connect = page.getByRole("button", {
    name: "Conectar WhatsApp pela Meta",
  });
  await connect.click();
  await expect(
    page.getByText("Confira se a conexão foi concluída")
  ).toBeVisible();
  await expect(connect).toHaveCount(0);
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  expect(connects).toBe(1);
});

test("Cashback keeps a single way into configuration without a duplicated period", async ({
  page,
}) => {
  await page.route("**/dashboard/cashback/program", (r) =>
    r.fulfill({
      json: {
        merchantId: "alpha",
        status: "disabled",
        draft: null,
        published: null,
        version: 0,
        configurationRevision: 0,
      },
    })
  );
  await page.goto("/e2e/dashboard.html?cashback");
  const configure = page.getByRole("button", {
    name: "Configurar regra",
    exact: true,
  });
  await expect(configure).toHaveCount(1);
  await expect(
    page.getByText(
      /Datas e horários de Brasília|Movimentações de |Desligado|Sem publicação|Saldos preservados/
    )
  ).toHaveCount(0);
  await screenSizes(page, "cashback");
  await configure.click();
  await expect(
    page.locator('[role="tab"][aria-selected="true"]')
  ).toContainText(/Configura|Regras/);
});

test("Knowledge test shows the answer, sources and the independent quota", async ({
  page,
}) => {
  await page.route("**/knowledge/test", (r) =>
    r.fulfill({
      json: {
        status: "answered",
        quota: { remaining: 19, limit: 20, renewsAt: "2027-01-01T03:00:00Z" },
        answer:
          "Para iniciar a troca, informe o número do pedido à equipe da loja.",
        sources: [{ type: "policy", id: "trocas" }],
      },
    })
  );
  await page.goto("/e2e/dashboard.html?knowledge");
  await page.getByRole("tab", { name: "Status" }).click();
  await page
    .getByLabel("Pergunta sobre a loja")
    .fill("Como funciona a troca de produtos?");
  await page.getByRole("button", { name: "Testar pergunta" }).click();
  await expect(page.getByText("19 de 20 perguntas disponíveis")).toBeVisible();
  await expect(page.getByText("Política · trocas")).toBeVisible();
  await screenSizes(page, "resposta");
});

test("An onboarding outage still allows managing an already connected number", async ({
  page,
}) => {
  await page.route("**/merchants/alpha/whatsapp/onboarding", (r) =>
    r.fulfill({ status: 503, json: {} })
  );
  await page.route("**/merchants/alpha/whatsapp/connection", (r) =>
    r.fulfill({
      json: {
        enabled: true,
        status: "active",
        whatsappNumber: "5511000000000",
      },
    })
  );
  await page.goto("/e2e/dashboard.html?whatsapp#whatsapp-seller");
  await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Abrir fila de atendimento" })
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Conectar WhatsApp pela Meta" })
  ).toHaveCount(0);
});

test("WhatsApp authorization shows the real deadline and renews without disconnecting", async ({page}) => {
  await page.addInitScript(() => {
    Object.assign(window, { FB: {
      init() {},
      login(done: (r: unknown) => void) {
        window.dispatchEvent(new MessageEvent("message", {
          origin: "https://www.facebook.com",
          data: {type:"WA_EMBEDDED_SIGNUP", event:"FINISH", data:{waba_id:"12345",phone_number_id:"23456"}},
        }));
        done({authResponse:{code:"local-only"}});
      },
    }});
  });
  let days = 6;
  const writes: string[] = [];
  await page.route("**/merchants/alpha/whatsapp/**", async r => {
    const action = new URL(r.request().url()).pathname.split("/whatsapp/")[1];
    if (action === "onboarding") return r.fulfill({json:{configured:true,appId:"123",configId:"321"}});
    if (r.request().method() === "POST") writes.push(action);
    if (action === "meta/connect") days = 60;
    return r.fulfill({json:{
      status:days < 0 ? "expired":"active", enabled:days >= 0, provider:"META_CLOUD",
      whatsappNumber:"5511000000000", authorizationExpiresAt:new Date(Date.now()+days*86400000).toISOString(),
    }});
  });
  await page.goto("/e2e/dashboard.html?whatsapp#whatsapp-seller");
  for (const [width, start, button] of [[1280,6,"Renovar autorização"],[390,-1,"Reconectar WhatsApp"]] as const) {
    days = start;
    await page.setViewportSize({width,height:840});
    await page.reload();
    await expect(page.getByText(/Brasília/).first()).toBeVisible();
    if (days < 0) await expect(page.getByText("WhatsApp Business ativo")).toHaveCount(0);
    await capture(page, "prazo-" + width);
    await page.getByRole("button",{name:button,exact:true}).click();
    await expect(page.getByText(/Autorização válida até/)).toBeVisible();
    await expect(page.getByText("WhatsApp Business ativo")).toBeVisible();
  }
  expect(writes).toEqual(["meta/connect","meta/connect"]);
});

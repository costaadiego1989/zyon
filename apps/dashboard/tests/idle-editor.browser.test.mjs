import { test } from "node:test";
import assert from "node:assert/strict";
import { capture, checkWidth, expect, openPanel } from "./journey-browser.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const configure = page => button(page, "Configurar sinal: Inatividade");
const apply = page => button(page, "Aplicar ao rascunho");
const save = page => button(page, "Salvar configurações");
const legacy = { mode: "legacy", revision: 0 };
const existing = {
  storefront: { mode: "fixed", text: "Quer ajuda com a escolha?", revision: 2 },
  whatsapp: { mode: "ai", tone: "premium", revision: 4 },
};
const agent = { tone: "friendly", persona: "Explique com calma" };
const widths = [360, 1280];

async function visit(width, exercise, { idle = existing, enabled = true, menu = false, hold = false } = {}) {
  const state = {
    revision: 1, writes: [], conflict: false, unavailable: false,
    settings: {
      merchantId: "loja", mode: "silent_until_trigger", idle: { ...structuredClone(idle), agent },
      widgetBehavior: { position: "bottom_right", startMinimized: true, openWidgetOnTrigger: true, initialDelaySeconds: 0, presentationMode: "fab" },
      interventionPolicy: { minimumAbandonmentScore: 0.7, cooldownSeconds: 120, maxInterventionsPerSession: 3, idleSeconds: 180 },
      triggerRules: [{ trigger: "idle_30_seconds", enabled, priority: 60 }],
      suppressionRules: { suppressAfterOfferAccepted: true, respectBuyerOptOut: true, suppressedSteps: [], blockedRegions: [] },
      handoff: { enabled: false, message: "", channels: [] }, advancedRules: [],
    },
  };
  const ready = hold ? new Promise(resolve => { state.release = resolve; }) : Promise.resolve();
  const etag = () => '"' + state.revision + '"';
  await openPanel({ tab: menu ? "team" : "settings", width, respond: async (path, _params, request) => {
    if (path === "/coupons") return { json: [] };
    if (path !== "/checkout-settings") return;
    if (request.method() === "GET") {
      await ready;
      if (state.unavailable) return { status: 503, json: {} };
    } else if (request.method() === "PUT") {
      const patch = request.postDataJSON();
      const match = request.headers()["if-match"];
      state.writes.push({ match, patch });
      const { idlePolicy, interventionPolicy } = patch;
      const saved = state.settings.idle[idlePolicy.channel];
      if (match !== etag() || saved.revision !== idlePolicy.expectedRevision || state.conflict) return { status: 412, json: {} };
      const { channel, expectedRevision, ...value } = idlePolicy;
      state.settings.idle[channel] = { ...value, revision: expectedRevision + 1 };
      Object.assign(state.settings.interventionPolicy, interventionPolicy);
      state.revision++;
    } else return { status: 405, json: {} };
    return { json: state.settings, headers: { etag: etag() } };
  }}, async page => {
    if (menu) {
      if (width === 360) await button(page, "Abrir menu").click();
      await field(page, "Buscar no menu").fill("checkout");
      await button(page.locator("#dashboard-menu"), "Checkout").click();
    }
    await exercise(page, state);
  });
}

async function openEditor(page) {
  await expect(page.getByText("Sinais do comprador", { exact: true })).toBeVisible();
  await configure(page).click();
  await expect(field(page, "Tempo de inatividade")).toBeVisible();
}
async function measure(page, width, state) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".ui-dialog").evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await checkWidth(page, width, ".ui-dialog :is(input, select, textarea, button, legend, label), .ui-dialog__body");
  const overflow = await page.locator(".ui-dialog, .ui-dialog__body, .cfg-idle-channel, .cfg-idle-channel label")
    .evaluateAll(nodes => nodes.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className));
  assert.deepEqual(overflow, []);
  await capture(page, "tone-P3-" + state);
}
async function saveAndReopen(page) {
  await apply(page).click();
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(page.locator(".cfg-dirty-pill")).toHaveCount(0);
  await page.reload();
  await openEditor(page);
}

test("Zyon_IDL_01", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    const toggle = page.getByRole("switch", { name: "Inatividade", exact: true });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await checkWidth(page, width, ".cfg-save, [aria-label='Configurar sinal: Inatividade'], .cfg-controls [role=tab]");
    await page.getByRole("tab", { name: "Regras avançadas" }).click();
    await expect(page.locator("#checkout-rules")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#checkout-discounts")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#checkout-triggers")).toBeVisible();
    await capture(page, "tone-P3-checkout");
    await openEditor(page);
    for (const channel of ["Storefront", "WhatsApp"]) {
      const mode = field(page, "Modo no " + channel);
      await expect(mode).toHaveValue("legacy");
      await expect(mode.locator("option")).toHaveText(["Manter configuração atual", "Texto fixo", "IA contextual"]);
    }
    await measure(page, width, "legacy");
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(save(page)).toBeDisabled();
    assert.deepEqual(state.writes, []);
  }, { idle: { storefront: legacy, whatsapp: legacy }, enabled: false, menu: true });
});

test("Zyon_IDL_02", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    await openEditor(page);
    await expect(field(page, "Mensagem no Storefront")).toHaveValue(existing.storefront.text);
    await expect(field(page, "Tom no WhatsApp")).toHaveValue("premium");
    await field(page, "Modo no Storefront").selectOption("ai");
    const tone = field(page, "Tom no Storefront");
    await expect(tone).toHaveValue("inherit");
    await expect(page.getByText(/Explique com calma/)).toBeVisible();
    await tone.focus();
    await page.keyboard.press("ArrowDown");
    await expect(tone).toHaveValue("consultative");
    await saveAndReopen(page);
    await expect(field(page, "Tom no Storefront")).toHaveValue("consultative");
    await expect(field(page, "Tom no WhatsApp")).toHaveValue("premium");
    assert.deepEqual(state.writes, [{ match: '"1"', patch: {
      idlePolicy: { channel: "storefront", expectedRevision: 2, mode: "ai", tone: "consultative" } } }]);
    assert.deepEqual(state.settings.idle.whatsapp, existing.whatsapp);
    await measure(page, width, "tones");
  });
});

test("Zyon_IDL_13", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    await openEditor(page);
    await field(page, "Modo no Storefront").selectOption("fixed");
    const text = field(page, "Mensagem no Storefront");
    await text.fill("A".repeat(301));
    await expect(text).toHaveAttribute("aria-invalid", "true");
    await expect(apply(page)).toBeDisabled();
    await measure(page, width, "invalid");
    await text.fill("Posso ajudar na escolha?");
    await field(page, "Modo no WhatsApp").selectOption("ai");
    await field(page, "Tom no WhatsApp").selectOption("custom");
    await field(page, "Estilo no WhatsApp").fill("Explique sem jargão");
    await expect(field(page, "Estilo no WhatsApp")).toBeInViewport({ ratio: 1 });
    await expect(apply(page)).toBeEnabled();
    await measure(page, width, "custom");
    await saveAndReopen(page);
    await expect(field(page, "Mensagem no Storefront")).toHaveValue("Posso ajudar na escolha?");
    await expect(field(page, "Estilo no WhatsApp")).toHaveValue("Explique sem jargão");
    assert.deepEqual(state.settings.idle, { storefront: { mode: "fixed", text: "Posso ajudar na escolha?", revision: 1 },
      whatsapp: { mode: "ai", tone: "custom", customTone: "Explique sem jargão", revision: 1 }, agent });
    await field(page, "Modo no Storefront").selectOption("ai");
    await field(page, "Tom no Storefront").selectOption("technical");
    await field(page, "Modo no WhatsApp").selectOption("fixed");
    await field(page, "Mensagem no WhatsApp").fill("Quer revisar a compra?");
    await saveAndReopen(page);
    await expect(field(page, "Tempo de inatividade")).toHaveValue("180");
    await expect(field(page, "Tom no Storefront")).toHaveValue("technical");
    await expect(field(page, "Mensagem no WhatsApp")).toHaveValue("Quer revisar a compra?");
    assert.deepEqual(state.writes.map(write => write.match), ['"1"', '"2"', '"3"', '"4"']);
    assert.deepEqual(state.settings.idle, { storefront: { mode: "ai", tone: "technical", revision: 2 },
      whatsapp: { mode: "fixed", text: "Quer revisar a compra?", revision: 2 }, agent });
    assert.deepEqual(state.settings.interventionPolicy, { minimumAbandonmentScore: 0.7, cooldownSeconds: 120,
      maxInterventionsPerSession: 3, idleSeconds: 180 });
    await measure(page, width, "inverted");
  }, { idle: { storefront: legacy, whatsapp: legacy } });
});

test("carregamento, conflito e falha de recarga mantêm o texto local", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    try {
      await expect(page.getByText("Carregando configurações…", { exact: true })).toBeVisible();
      await expect(page.locator(".cfg-save")).toBeDisabled();
      await capture(page, "tone-P3-loading");
    } finally { state.release(); }
    await openEditor(page);
    await field(page, "Mensagem no Storefront").fill("Texto em revisão");
    await field(page, "Tempo de inatividade").fill("240");
    await apply(page).click();
    state.conflict = true;
    await save(page).click();
    const retry = button(page, "Recarregar configurações");
    await expect(retry).toBeVisible();
    state.unavailable = true;
    await retry.click();
    await expect(page.locator(".cfg-banner.err")).toContainText("Erro ao carregar");
    await expect(save(page)).toBeDisabled();
    await checkWidth(page, width, ".cfg-save, .cfg-banner button");
    await capture(page, "tone-P3-retry");
    state.unavailable = false;
    state.conflict = false;
    await retry.click();
    await expect(save(page)).toBeEnabled();
    await openEditor(page);
    await expect(field(page, "Mensagem no Storefront")).toHaveValue("Texto em revisão");
    assert.equal(state.writes.length, 1);
    await saveAndReopen(page);
    await expect(field(page, "Mensagem no Storefront")).toHaveValue("Texto em revisão");
    assert.equal(state.settings.idle.storefront.revision, 3);
    await expect(field(page, "Tempo de inatividade")).toHaveValue("240");
    assert.equal(state.settings.interventionPolicy.idleSeconds, 240);
    assert.equal(state.settings.interventionPolicy.cooldownSeconds, 120);
  }, { hold: true });
});

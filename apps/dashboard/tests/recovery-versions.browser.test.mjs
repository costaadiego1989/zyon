import { test } from "node:test";
import assert from "node:assert/strict";
import { capture, checkWidth, expect, openPanel } from "./journey-browser.mjs";

const widths = [360, 1280];
const labels = ["Primeiro contato", "Lembrete de 24 horas", "Lembrete de 72 horas"];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const message = page => field(page, "Mensagem do WhatsApp");
const email = page => field(page, "Mensagem de e-mail");
const select = (page, step) => button(page, labels[step]).click();
const tab = page => page.getByRole("tab", { name: "Mensagens", exact: true });
const stamp = "2026-12-21T13:00:00.000Z";

function version(step, channel, revision) {
  const whatsapp = channel === "whatsapp";
  return { id: channel + "-" + step + "-" + revision, step, channel, revision,
    tone: ["friendly", "direct", "premium"][step], customTone: null,
    body: (whatsapp ? "WhatsApp" : "E-mail") + " · " + labels[step] + " v" + revision + " para {{buyerName}}. Veja {{link}}",
    subject: whatsapp ? null : labels[step], status: whatsapp ? "approved" : "active", reason: null, createdAt: stamp };
}
function versions(step, channel) {
  const latest = version(step, channel, 2);
  return { revision: 2, active: latest, candidate: null, source: "step", history: [latest, version(step, channel, 1)] };
}
const attempt = { id: "rec_contact", session_id: "session", status: "sent", customer: { name: "Ana Local", phone: "+5511999991111" },
  created_at: stamp, sent_at: stamp, channel: "whatsapp_template", delivery_status: "accepted", template_source: "step", template_revision: 1 };
const dayOne = "2026-12-22T13:00:00.000Z";
const dayThree = "2026-12-24T13:00:00.000Z";
const detail = { ...attempt, strategy: "offer_coupon", follow_ups: [
  { id: "reminder", step: 1, due_at: dayOne, sent_at: dayOne, status: "sent", channel: "email" },
  { id: "last", step: 2, due_at: dayThree, sent_at: dayThree, status: "sent", channel: "whatsapp_template" }],
  messages: [{ id: "first", step: 0, status: "accepted", correlation_id: attempt.id, recipient: "+5511999991111", template_source: "step",
    template_revision: 1, channel: "whatsapp_template", created_at: stamp, sent_at: stamp, body: "Ana, seu carrinho está em https://loja.example/retomar" },
  { id: "second", step: 1, status: "accepted", correlation_id: "reminder", recipient: "ana@example.invalid", template_source: "legacy",
    template_revision: null, channel: "email", created_at: dayOne, sent_at: dayOne, body: "Confira os itens que você escolheu." },
  { id: "third", step: 2, status: "delivered", correlation_id: "last", recipient: "+5511999991111", template_source: "step",
    template_revision: 5, channel: "whatsapp_template", created_at: dayThree, sent_at: dayThree, delivered_at: "2026-12-24T13:00:07.000Z",
    body: "Ana, quer revisar seu carrinho pela última vez?" }] };

async function visit(width, exercise, { hold = false } = {}) {
  const state = { writes: [], failEmail: false, offline: false, generations: [], restores: [] };
  const ready = hold ? new Promise(done => { state.release = done; }) : Promise.resolve();
  const settings = { whatsappConnected: true, effectiveChannel: "whatsapp_template",
    email: { subject: "Carrinho", body: "Convite {{link}}" }, whatsapp: { revision: 3, body: "Retome {{link}}", status: "approved" },
    steps: [0, 1, 2].map(step => ({ step, whatsapp: versions(step, "whatsapp"), email: versions(step, "email") })) };
  const data = {
    "/checkout-settings": { advancedRules: [] }, "/merchant/coupons": [], "/coupons": [],
    "/dashboard/cart-recovery/config": { config: { active_strategy: "personalized_cross_sell" } },
    "/dashboard/cart-recovery/metrics": { total_abandoned: 1, total_attempts: 1, total_recovered: 0, revenue_recovered_brl: 0 },
    "/dashboard/cart-recovery/attempts": { data: [attempt], total: 1 }, "/dashboard/cart-recovery/attempts/rec_contact": detail,
  };
  await openPanel({ tab: "cart-recovery", width, respond: async (path, params, request) => {
    if (path in data) return { json: data[path] };
    if (!path.startsWith("/cart-recovery/templates")) return;
    if (request.method() === "GET") {
      await ready;
      return state.offline ? { status: 503, json: {} } : { json: settings };
    }
    const input = request.postDataJSON();
    const { step, channel, expectedRevision } = input;
    if (path.endsWith("/generate")) {
      state.generations.push(input);
      return { json: { step, source: "ai", email: { body: "IA e-mail {{link}}", subject: "Seu carrinho" }, whatsapp: { body: "IA WhatsApp {{link}}" } } };
    }
    const saved = settings.steps[step][channel];
    if (expectedRevision !== saved.revision) return { status: 409, json: {} };
    const restoring = path.endsWith("/restore");
    if (restoring) state.restores.push(input);
    else if (request.method() === "PUT") state.writes.push(input);
    else return { status: 405, json: {} };
    if (channel === "email" && state.failEmail) return { status: 503, json: {} };
    const edit = restoring ? saved.history.find(v => v.id === input.versionId) : input;
    const value = { ...version(step, channel, ++saved.revision), body: edit.body, tone: edit.tone,
      customTone: edit.customTone ?? null, subject: edit.subject ?? null };
    if (channel === "whatsapp" && !restoring) {
      value.status = "submitted";
      saved.candidate = value;
    } else {
      saved.active = value;
      saved.candidate = null;
    }
    saved.history.unshift(value);
    return { json: value };
  }}, async page => {
    await tab(page).click();
    await exercise(page, state);
  });
}

async function measure(page, width, name) {
  await page.evaluate(() => document.fonts.ready);
  await checkWidth(page, width, ".recovery-page-tabs button, .recovery-steps :is(input,select,textarea,label,legend,summary,[role=status],[role=alert]), .recovery-steps button:not(details:not([open]) button)");
  const overflow = await page.locator(".recovery-steps :is(button,label,fieldset,legend,summary,[role=status],[role=alert],p)")
    .evaluateAll(nodes => nodes.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => [el.tagName, el.textContent]));
  assert.deepEqual(overflow, []);
  await capture(page, "tone-P7-" + name);
  if (name === "history" || name === "step-1") {
    for (const [target, suffix] of [[message(page), "whatsapp"], [email(page), "email"]]) {
      await target.evaluate(el => el.scrollIntoView({ block: "center" }));
      await capture(page, "tone-P7-" + name + "-" + suffix);
    }
  }
}

test("Zyon_TPL_01", async () => {
  for (const width of widths) await visit(width, async page => {
    for (const step of [0, 1, 2]) {
      await button(page, labels[step]).press("Enter");
      await expect(button(page, labels[step])).toHaveAttribute("aria-pressed", "true");
      await expect(message(page)).toHaveValue(version(step, "whatsapp", 2).body);
      await expect(email(page)).toHaveValue(version(step, "email", 2).body);
      await expect(field(page, "Assunto do e-mail")).toHaveValue(labels[step]);
    }
  });
});

test("Zyon_TPL_02", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    await select(page, 1);
    await field(page, "Tom do WhatsApp").selectOption("custom");
    await field(page, "Tom personalizado do WhatsApp").fill("Seja breve");
    await message(page).fill("Novo texto {{link}}");
    await button(page, "Salvar e enviar para análise").click();
    await expect(page.getByRole("status").getByText("Versão 3 · Em análise pela Meta")).toBeVisible();
    await expect(page.getByRole("group", { name: "WhatsApp", exact: true })).toContainText("Em uso · Versão 2");
    assert.deepEqual(state.writes, [{ step: 1, channel: "whatsapp", tone: "custom", customTone: "Seja breve", expectedRevision: 2, body: "Novo texto {{link}}" }]);
    await page.reload();
    await tab(page).click();
    for (const step of [0, 2]) {
      await select(page, step);
      await expect(field(page, "Tom do WhatsApp")).toHaveValue(version(step, "whatsapp", 2).tone);
      await expect(message(page)).toHaveValue(version(step, "whatsapp", 2).body);
    }
    await select(page, 1);
    await expect(field(page, "Tom personalizado do WhatsApp")).toHaveValue("Seja breve");
    await expect(email(page)).toHaveValue(version(1, "email", 2).body);
    await page.getByText("Histórico do WhatsApp (3)", { exact: true }).click();
    await measure(page, width, "history");
    await button(page, "Restaurar versão 1").click();
    await expect(message(page)).toHaveValue(version(1, "whatsapp", 1).body);
    await expect(page.getByRole("group", { name: "WhatsApp", exact: true })).toContainText("Em uso · Versão 4");
    assert.deepEqual(state.restores, [{ step: 1, channel: "whatsapp", versionId: "whatsapp-1-1", expectedRevision: 3 }]);
  });
});

test("Zyon_TPL_03", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    await select(page, 1);
    await field(page, "Tom do e-mail").selectOption("consultative");
    await button(page, "Gerar mensagens com IA").click();
    await expect(message(page)).toHaveValue("IA WhatsApp {{link}}");
    await expect(email(page)).toHaveValue("IA e-mail {{link}}");
    await expect(page.getByText(/Rascunhos gerados com IA/)).toBeVisible();
    await page.getByText("Prévia do WhatsApp", { exact: true }).click();
    await page.getByText("Prévia do e-mail", { exact: true }).click();
    await expect(page.getByText("IA WhatsApp https://loja.example/carrinho")).toBeVisible();
    await expect(page.getByText("IA e-mail https://loja.example/carrinho")).toBeVisible();
    await checkWidth(page, width, ".recovery-steps details[open] .recovery-message-body");
    await measure(page, width, "preview");
    await select(page, 0);
    await expect(email(page)).toHaveValue(version(0, "email", 2).body);
    await select(page, 1);
    await expect(field(page, "Assunto do e-mail")).toHaveValue("Seu carrinho");
    assert.deepEqual(state.generations, [{ step: 1, tones: {
      email: { expectedRevision: 2, tone: "consultative" }, whatsapp: { expectedRevision: 2, tone: "direct" },
    } }]);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.restores, []);
  });
});

test("Zyon_TPL_10", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    state.failEmail = true;
    await select(page, 1);
    await message(page).fill("Novo convite {{link}}");
    await email(page).fill("Assunto pendente {{link}}");
    await button(page, "Salvar e enviar para análise").click();
    await expect(page.getByRole("group", { name: "WhatsApp", exact: true })).toContainText("Versão 3 salva.");
    await expect(page.getByRole("group", { name: "E-mail", exact: true }).getByRole("alert")).toContainText("rascunho foi preservado");
    await expect(email(page)).toHaveValue("Assunto pendente {{link}}");
    await measure(page, width, "partial");
    state.failEmail = false;
    await button(page, "Salvar mensagens").click();
    await expect(page.getByRole("group", { name: "E-mail", exact: true })).toContainText("Versão 3 salva.");
    assert.deepEqual(state.writes.map(w => w.channel).sort(), ["email", "email", "whatsapp"]);
    assert.equal(state.writes.at(-1).expectedRevision, 2);
  });
});

test("Zyon_REC_08", async () => {
  for (const width of widths) await visit(width, async page => {
    await button(page, "Ver tentativas").click();
    await button(page, "Ana Local").click();
    const detail = page.getByRole("dialog", { name: /Detalhes da recuperação/ });
    const first = detail.getByRole("region", { name: "Mensagem por WhatsApp" }).first();
    await expect(detail.getByRole("region")).toHaveCount(3);
    await expect(first.locator("li").filter({ hasText: "Enviada ao provedor" })).toContainText("21/12/2026, 10:00:00");
    await expect(first).toContainText("Versão 1");
    await expect(first).toContainText("(11) 99999-1111");
    await expect(first).toContainText("21/12/2026, 10:00:00");
    await expect(first).toContainText("Ana, seu carrinho está em https://loja.example/retomar");
    await expect(first).not.toContainText(/Entregue|Lido|[+]55/);
    await expect(detail).toContainText("Primeiro contato");
    await expect(detail).toContainText("Lembrete de 24 horas");
    const follow = detail.locator(".recovery-follow-up").filter({ hasText: "Lembrete de 24 horas" })
      .getByRole("region", { name: "Mensagem por E-mail" });
    await expect(follow.locator("li").filter({ hasText: "Enviada ao provedor" })).toContainText("22/12/2026, 10:00:00");
    const last = detail.locator(".recovery-follow-up").filter({ hasText: "Lembrete de 72 horas" })
      .getByRole("region", { name: "Mensagem por WhatsApp" });
    await expect(last).toContainText("Versão 5");
    await expect(last).toContainText("Ana, quer revisar seu carrinho pela última vez?");
    await expect(last.locator("li").filter({ hasText: "Enviada ao provedor" })).toContainText("24/12/2026, 10:00:00");
    await expect(last.locator("li").filter({ hasText: "Entrega" })).toContainText("24/12/2026, 10:00:07");
    await expect(follow).toContainText("Modelo compartilhado");
    await expect(follow).toContainText("Confira os itens que você escolheu.");
    await detail.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    await checkWidth(page, width, ".ui-dialog__body, .recovery-attempt-detail :is(.recovery-message-detail, .recovery-detail-title, .recovery-message-body)");
    await first.evaluate(el => el.scrollIntoView({ block: "center" }));
    await capture(page, "tone-P7-attempt");
    await follow.evaluate(el => el.scrollIntoView({ block: "center" }));
    await capture(page, "tone-P7-attempt-reminder");
    await last.evaluate(el => el.scrollIntoView({ block: "center" }));
    await capture(page, "tone-P7-attempt-last");
  });
});

test("Zyon_MSG_06", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    await expect(page.getByText("Carregando suas mensagens…")).toBeVisible();
    await expect(button(page, "Salvar mensagens")).toHaveCount(0);
    state.offline = true;
    state.release();
    await expect(page.getByRole("alert")).toContainText("Não foi possível atualizar");
    state.offline = false;
    await button(page, "Tentar novamente").click();
    for (const step of [0, 1, 2]) {
      await select(page, step);
      await expect(message(page)).toBeVisible();
      await measure(page, width, "step-" + step);
    }
    await email(page).fill("Sem link");
    await expect(page.getByRole("alert")).toContainText("Inclua {{link}}");
    await expect(button(page, "Salvar mensagens")).toBeDisabled();
    await measure(page, width, "invalid");
    state.offline = true;
    await button(page, "Atualizar estado").click();
    await expect(page.getByText(/Não foi possível atualizar/)).toBeVisible();
    state.offline = false;
    await button(page, "Atualizar estado").click();
    await expect(page.getByText(/Não foi possível atualizar/)).toHaveCount(0);
    await expect(email(page)).toHaveValue("Sem link");
    assert.deepEqual(state.writes, []);
  }, { hold: true });
});

test("Zyon_TPL_05", async () => {
  for (const width of widths) await visit(width, async (page, state) => {
    const atLimit = "a".repeat(1014) + "🛍{{link}}!";
    const send = button(page, "Salvar e enviar para análise");
    await message(page).fill(atLimit + "x");
    await expect(page.getByText(/1.025 \/ 1.024/)).toBeVisible();
    await expect(send).toBeDisabled();
    await message(page).fill(atLimit);
    await expect(page.getByText(/1.024 \/ 1.024/)).toBeVisible();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByRole("status").getByText("Versão 3 · Em análise pela Meta")).toBeVisible();
    assert.deepEqual(state.writes.map(w => w.body), [atLimit]);
  });
});

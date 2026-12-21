import { expect, test, vi } from "vitest";
import {
  generateRecoveryStep, getRecoveryTemplates, restoreRecoveryStep, saveRecoveryStep,
  type RecoveryTemplates, type RecoveryTemplateVersion,
} from "./cart-recovery-templates.js";
import { DashboardHttpError } from "../http/error.js";

const base = "https://api.example.test";
const path = base + "/v1/cart-recovery/templates";
const legacy: RecoveryTemplates = {
  email: { subject: "Carrinho", body: "Acesse {{link}}" },
  whatsapp: { body: "Veja {{link}} aqui", revision: 1, status: "approved", rejectionReason: null },
  whatsappConnected: true, effectiveChannel: "whatsapp_template",
};
const approved: RecoveryTemplateVersion = {
  id: "approved", step: 1, channel: "whatsapp", revision: 1, tone: "friendly", customTone: null,
  subject: null, body: "Primeiro {{link}} aqui", status: "approved", reason: null, createdAt: "2026-12-21T00:00:00Z",
};
const submitted: RecoveryTemplateVersion = {
  ...approved, id: "pending", status: "submitted", revision: 2, tone: "direct", body: "Novo {{link}} aqui",
};
const tones = { email: { expectedRevision: 0, tone: "custom", customTone: "Tom suave" },
  whatsapp: { expectedRevision: 1, tone: "direct" } } as const;

test("GET distinguishes unavailable reads, a legacy pair and each step's actual selection", async () => {
  const shared = { source: "legacy", revision: 0, active: null, candidate: null, history: [] };
  const scoped = { source: "step", revision: 2, active: approved, candidate: submitted, history: [submitted, approved] };
  const steps = [0, 1, 2].map(step => ({ step, email: shared, whatsapp: step === 1 ? scoped : shared }));
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    .mockResolvedValueOnce(Response.json(legacy))
    .mockResolvedValueOnce(Response.json({ ...legacy, steps }));
  await expect(getRecoveryTemplates(base, fetchImpl)).rejects.toMatchObject({ status: 503, responseBody: "unavailable" });
  expect(await getRecoveryTemplates(base, fetchImpl)).toEqual(legacy);
  const loaded = await getRecoveryTemplates(base, fetchImpl);
  expect(loaded.steps).toEqual(steps);
  expect(loaded.steps?.[1]?.whatsapp.active?.id).toBe("approved");
  expect(loaded.steps?.[1]?.whatsapp.candidate?.id).toBe("pending");
});

test("two independent PUTs retain a late conflict and the earlier submitted version, excluding server-owned fields", async () => {
  const error = JSON.stringify({ code: "template_revision_conflict", detail: "Nova edição" });
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const fetchImpl = vi.fn<typeof fetch>(async (_, init) => {
    if (JSON.parse(String(init?.body)).channel === "email") return pending;
    return Response.json(submitted);
  });
  const changes = {
    email: { ...tones.email, ...legacy.email, merchantId: "foreign" },
    whatsapp: { ...tones.whatsapp, body: submitted.body, status: "approved", authorId: "override" },
  };
  const saving = saveRecoveryStep(base, 1, changes, fetchImpl);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  finish(new Response(error, { status: 409 }));
  const result = await saving;
  expect(result.whatsapp).toEqual({ ok: true, version: submitted });
  expect(result.email).toMatchObject({ ok: false, error: { status: 409, responseBody: error } });
  if (result.email?.ok === false) expect(result.email.error).toBeInstanceOf(DashboardHttpError);
  const payloads = fetchImpl.mock.calls.map(([url, init]) => {
    expect(url).toBe(path);
    expect(init).toMatchObject({ method: "PUT", credentials: "include" });
    return JSON.parse(String(init?.body));
  });
  expect(payloads).toEqual(expect.arrayContaining([
    { step: 1, channel: "email", ...tones.email, ...legacy.email },
    { step: 1, channel: "whatsapp", ...tones.whatsapp, body: submitted.body },
  ]));
  const keys = fetchImpl.mock.calls.map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(2);
});

test("retrying one channel never posts another draft and an invalid success cannot replace the selection", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...submitted, step: 0 }))
    .mockResolvedValueOnce(Response.json(submitted));
  const changes = { whatsapp: { ...tones.whatsapp, body: submitted.body } };
  const failed = await saveRecoveryStep(base, 1, changes, fetchImpl);
  expect(failed.whatsapp?.ok).toBe(false);
  expect(failed.email).toBeUndefined();
  expect(await saveRecoveryStep(base, 1, changes, fetchImpl)).toEqual({ whatsapp: { ok: true, version: submitted } });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  for (const [, init] of fetchImpl.mock.calls) expect(JSON.parse(String(init?.body)).channel).toBe("whatsapp");
});

test("generation requests only both tones and revisions, rejects another step and keeps the server retry delay", async () => {
  const response = { step: 1, source: "ai", email: legacy.email, whatsapp: { body: legacy.whatsapp.body } };
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(response))
    .mockResolvedValueOnce(Response.json({ ...response, step: 2 }))
    .mockResolvedValueOnce(new Response("limited", { status: 429, headers: { "retry-after": "35" } }));
  const withExtras = { email: { ...tones.email, contact: "private" }, whatsapp: { ...tones.whatsapp, ...legacy.whatsapp } };
  expect(await generateRecoveryStep(base, 1, withExtras, fetchImpl)).toEqual(response);
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(url).toBe(path + "/generate");
  expect(init).toMatchObject({ method: "POST", credentials: "include" });
  expect(JSON.parse(String(init?.body))).toEqual({ step: 1, tones });
  await expect(generateRecoveryStep(base, 1, tones, fetchImpl)).rejects.toThrow("invalid_generated_templates");
  await expect(generateRecoveryStep(base, 1, tones, fetchImpl)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 35 });
});

test("restore submits only the source id, channel, step and expected revision and returns a new version", async () => {
  const restored = { ...approved, id: "restored", revision: 3 };
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(restored));
  const scope = { step: 1, channel: "whatsapp", versionId: approved.id, expectedRevision: 2 } as const;
  const input = { ...scope, merchantId: "foreign", status: "approved", body: "override" };
  expect(await restoreRecoveryStep(base, input, fetchImpl)).toEqual(restored);
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(url).toBe(path + "/restore");
  expect(init).toMatchObject({ method: "POST", credentials: "include" });
  expect(JSON.parse(String(init?.body))).toEqual(scope);
});

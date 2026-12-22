/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useRecoveryTemplates } from "./useRecoveryTemplates.js";
import { DashboardHttpError } from "../../api/http/error.js";
import type { RecoveryTemplates, RecoveryTemplateVersion } from "../../api/endpoints/cart-recovery-templates.js";

const remote = vi.hoisted(() => ({
  getRecoveryTemplates: vi.fn(), saveRecoveryStep: vi.fn(), restoreRecoveryStep: vi.fn(), generateRecoveryStep: vi.fn(),
}));
vi.mock("../../api/endpoints/cart-recovery-templates.js", () => remote);

const version = (revision: number): RecoveryTemplateVersion => ({
  id: "version-" + revision, step: 1, channel: "whatsapp", revision, tone: "direct", customTone: null,
  body: "WhatsApp " + revision + " {{link}}", subject: null, status: "approved", reason: null, createdAt: "",
});
function settings(revision = 1): RecoveryTemplates {
  const empty = { revision: 0, source: "legacy" as const, history: [], candidate: null, active: null };
  return { email: { subject: "Retome", body: "E-mail {{link}}" }, whatsapp: { revision: 5, status: "approved",
    rejectionReason: null, body: "Compartilhado {{link}}" }, whatsappConnected: true, effectiveChannel: "whatsapp_template",
    steps: ([0, 1, 2] as const).map(step => ({ step, email: empty, whatsapp: step !== 1 ? empty : {
      revision, source: "step", history: Array.from({ length: revision }, (_, i) => version(i + 1)),
      candidate: null, active: version(revision) } })) };
}

let vm: ReturnType<typeof useRecoveryTemplates>;
let root: Root;
function Editor() { vm = useRecoveryTemplates("/local"); return null; }
async function mount(revision = 1) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  remote.getRecoveryTemplates.mockResolvedValue(settings(revision));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Editor)));
  act(() => vm.selectStep(1));
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.resetAllMocks();
});

it("Zyon_MSG_02", async () => {
  await mount();
  let resolve!: (result: object) => void;
  remote.generateRecoveryStep.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  act(() => vm.editStep("email", { tone: "custom", customTone: "Tom leve" }));
  act(() => { void vm.generateStep(); });
  expect(remote.generateRecoveryStep).toHaveBeenCalledWith("/local", 1, {
    email: { expectedRevision: 0, tone: "custom", customTone: "Tom leve" },
    whatsapp: { expectedRevision: 1, tone: "direct" },
  });
  act(() => vm.editStep("whatsapp", { body: "Meu texto {{link}}", tone: "friendly" }));
  await act(async () => resolve({ step: 1, source: "ai", email: { subject: "Novo", body: "IA {{link}}" }, whatsapp: { body: "IA {{link}}" } }));
  expect(vm.stage!.whatsapp.draft.body).toBe("Meu texto {{link}}");
  expect(vm.stage!.email.draft.body).toBe("E-mail {{link}}");
  expect(vm.generating).toBe(false);
  expect(remote.saveRecoveryStep).not.toHaveBeenCalled();
});

it("Zyon_MSG_05", async () => {
  remote.getRecoveryTemplates.mockRejectedValueOnce(new Error("offline"));
  await mount();
  expect(vm.error).toContain("atualizar");
  expect(vm.stage).toBeNull();
  await act(async () => { await vm.saveStep(); await vm.refresh(); });
  expect(remote.saveRecoveryStep).not.toHaveBeenCalled();
  act(() => vm.selectStep(1));
  act(() => vm.editStep("email", { subject: "Rascunho" }));
  remote.getRecoveryTemplates.mockRejectedValueOnce(new Error("offline"));
  await act(async () => vm.refresh());
  expect(vm.error).toContain("atualizar");
  remote.getRecoveryTemplates.mockResolvedValueOnce(settings(2));
  await act(async () => vm.refresh());
  expect(vm.error).toBeNull();
  expect(vm.stage!.email.draft.subject).toBe("Rascunho");
  expect(vm.stage!.whatsapp.draft.body).toBe("WhatsApp 2 {{link}}");
});

it("retains only the failed channel and resubmits only that draft", async () => {
  await mount();
  act(() => vm.editStep("email", { subject: "Assunto local" }));
  act(() => vm.editStep("whatsapp", { body: "WhatsApp 2 {{link}}" }));
  remote.saveRecoveryStep.mockResolvedValueOnce({ whatsapp: { ok: true, version: version(2) }, email: { ok: false, error: new Error() } });
  await act(async () => vm.saveStep());
  expect(vm.stage!.whatsapp.notice).toContain("salv");
  expect(vm.stage!.whatsapp.dirty).toBe(false);
  expect(vm.stage!.email.error).toContain("preservado");
  expect(vm.stage!.email.draft.subject).toBe("Assunto local");
  act(() => vm.selectStep(2));
  expect(vm.stage!.email.draft.subject).toBe("Retome");
  act(() => vm.selectStep(1));
  remote.saveRecoveryStep.mockResolvedValueOnce({ email: { ok: false, error: new Error() } });
  await act(async () => vm.saveStep());
  expect(remote.saveRecoveryStep).toHaveBeenLastCalledWith("/local", 1, {
    email: { expectedRevision: 0, tone: "inherit", subject: "Assunto local", body: "E-mail {{link}}" },
  });
});

it("refreshes a conflict, preserves the draft and restores with the current revision", async () => {
  await mount();
  act(() => vm.editStep("whatsapp", { body: "Local {{link}}" }));
  remote.saveRecoveryStep.mockResolvedValueOnce({ whatsapp: { ok: false, error: new DashboardHttpError(409, "template_revision_conflict") } });
  remote.getRecoveryTemplates.mockResolvedValueOnce(settings(2));
  await act(async () => vm.saveStep());
  expect(vm.stage!.whatsapp.conflict).toBe(true);
  expect(vm.stage!.whatsapp.draft.body).toBe("Local {{link}}");
  expect(vm.stage!.whatsapp.versions.active?.revision).toBe(2);
  await act(async () => vm.saveStep());
  expect(remote.saveRecoveryStep).toHaveBeenCalledTimes(1);
  act(() => vm.discardStep("whatsapp"));
  remote.restoreRecoveryStep.mockResolvedValueOnce({ ...version(3), body: version(1).body });
  await act(async () => vm.restoreStep("whatsapp", "version-1"));
  expect(remote.restoreRecoveryStep).toHaveBeenCalledWith("/local", { step: 1, channel: "whatsapp", versionId: "version-1", expectedRevision: 2 });
  expect(vm.stage!.whatsapp.versions.active?.revision).toBe(3);
  expect(vm.stage!.whatsapp.draft.body).toBe(version(1).body);
});

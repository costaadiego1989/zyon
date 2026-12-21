import type { IdleTone } from "@zyon/shared-types";
import { dashboardJson } from "../http/client.js";

export type RecoveryTemplateStatus =
  | "waiting_connection" | "draft" | "submitting" | "submitted" | "approved"
  | "rejected" | "paused" | "disabled" | "submission_unknown";

export type RecoveryStep = 0 | 1 | 2;
export type RecoveryChannel = "email" | "whatsapp";

export interface RecoveryTemplateVersion {
  id: string;
  step: RecoveryStep;
  channel: RecoveryChannel;
  revision: number;
  tone: IdleTone;
  customTone: string | null;
  body: string;
  subject: string | null;
  status: RecoveryTemplateStatus | "active";
  reason: string | null;
  createdAt: string;
}

export interface RecoveryChannelVersions {
  revision: number;
  source: "legacy" | "step";
  active: RecoveryTemplateVersion | null;
  candidate: RecoveryTemplateVersion | null;
  history: RecoveryTemplateVersion[];
}

export interface RecoveryTemplateStep {
  step: RecoveryStep;
  email: RecoveryChannelVersions;
  whatsapp: RecoveryChannelVersions;
}

export interface RecoveryTemplates {
  steps?: RecoveryTemplateStep[];
  suggested?: { email: { subject: string; body: string }; whatsapp: { body: string } };
  email: { subject: string; body: string };
  whatsapp: { body: string; revision: number; status: RecoveryTemplateStatus; approvedVersions?: Array<{ revision: number; body: string }>; rejectionReason: string | null };
  whatsappConnected: boolean;
  effectiveChannel: "whatsapp_template" | "email";
}

export interface RecoveryTemplatesUpdate {
  email: { subject: string; body: string };
  whatsapp: { body: string; revision: number };
}

export interface GeneratedRecoveryTemplates {
  source: "ai";
  email: { subject: string; body: string };
  whatsapp: { body: string };
}

export function generateRecoveryTemplates(apiBaseUrl: string, fetchImpl?: typeof fetch): Promise<GeneratedRecoveryTemplates> {
  return dashboardJson(apiBaseUrl, "/cart-recovery/templates/generate", { method: "POST", jsonBody: {} }, fetchImpl);
}

export function getRecoveryTemplates(apiBaseUrl: string, fetchImpl?: typeof fetch): Promise<RecoveryTemplates> {
  return dashboardJson(apiBaseUrl, "/cart-recovery/templates", {}, fetchImpl);
}

export function saveRecoveryTemplates(
  apiBaseUrl: string, draft: RecoveryTemplatesUpdate, fetchImpl?: typeof fetch,
): Promise<RecoveryTemplates> {
  // Approval status is authoritative on the server and never submitted by the editor.
  return dashboardJson(apiBaseUrl, "/cart-recovery/templates", {
    method: "PUT",
    jsonBody: { email: { subject: draft.email.subject, body: draft.email.body },
      whatsapp: { body: draft.whatsapp.body, revision: draft.whatsapp.revision } },
  }, fetchImpl);
}

export function restoreRecoveryTemplate(apiBaseUrl: string, revision: number, expectedRevision: number): Promise<RecoveryTemplates> {
  return dashboardJson(apiBaseUrl, "/cart-recovery/templates/restore", { method: "POST", jsonBody: { revision, expectedRevision } });
}

export interface RecoveryDraftTone {
  tone: IdleTone;
  customTone?: string;
  expectedRevision: number;
}

export interface RecoveryStepChanges {
  email?: RecoveryDraftTone & { subject: string; body: string };
  whatsapp?: RecoveryDraftTone & { body: string };
}

export type RecoveryStepResults = Partial<Record<RecoveryChannel,
  { ok: true; version: RecoveryTemplateVersion } | { ok: false; error: unknown }
>>;

function draftTone({ tone, expectedRevision, customTone }: RecoveryDraftTone) {
  return { tone, expectedRevision, ...(tone === "custom" ? { customTone } : {}) };
}

export async function generateRecoveryStep(
  apiBaseUrl: string, step: RecoveryStep, tones: Record<RecoveryChannel, RecoveryDraftTone>, fetchImpl?: typeof fetch,
) {
  const draft = await dashboardJson<GeneratedRecoveryTemplates & { step: RecoveryStep }>(
    apiBaseUrl, "/cart-recovery/templates/generate", {
      method: "POST", jsonBody: { step, tones: { email: draftTone(tones.email), whatsapp: draftTone(tones.whatsapp) } },
    }, fetchImpl);
  if (draft.step !== step || draft.source !== "ai") throw new Error("invalid_generated_templates");
  return draft;
}

function checkedVersion(version: RecoveryTemplateVersion, step: RecoveryStep, channel: RecoveryChannel, expectedRevision: number) {
  if (!version.id || version.step !== step || version.channel !== channel || version.revision !== expectedRevision + 1) {
    throw new Error("invalid_recovery_version");
  }
  return version;
}

export async function saveRecoveryStep(
  apiBaseUrl: string, step: RecoveryStep, changes: RecoveryStepChanges, fetchImpl?: typeof fetch,
): Promise<RecoveryStepResults> {
  const results: RecoveryStepResults = {};
  await Promise.all((["email", "whatsapp"] as const).map(async channel => {
    const input = changes[channel];
    if (!input) return;
    try {
      const saved = await dashboardJson<RecoveryTemplateVersion>(apiBaseUrl, "/cart-recovery/templates", {
        method: "PUT",
        jsonBody: { step, channel, ...draftTone(input), body: input.body,
          ...(channel === "email" ? { subject: changes.email?.subject } : {}) },
      }, fetchImpl);
      results[channel] = { ok: true, version: checkedVersion(saved, step, channel, input.expectedRevision) };
    } catch (error) {
      results[channel] = { ok: false, error };
    }
  }));
  return results;
}

export async function restoreRecoveryStep(
  apiBaseUrl: string,
  input: { step: RecoveryStep; channel: RecoveryChannel; versionId: string; expectedRevision: number },
  fetchImpl?: typeof fetch,
) {
  const { step, channel, versionId, expectedRevision } = input;
  const restored = await dashboardJson<RecoveryTemplateVersion>(apiBaseUrl, "/cart-recovery/templates/restore", {
    method: "POST", jsonBody: { step, channel, versionId, expectedRevision },
  }, fetchImpl);
  return checkedVersion(restored, step, channel, expectedRevision);
}

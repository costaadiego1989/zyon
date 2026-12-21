import type { RecoveryChannel, RecoveryDraftTone, RecoveryTemplateVersion, RecoveryTemplates, RecoveryTemplatesUpdate, RecoveryTemplateStatus } from "../../api/endpoints/cart-recovery-templates.js";

export const TEMPLATE_STATUS_LABELS: Record<RecoveryTemplateStatus, string> = {
  waiting_connection: "Aguardando conexão do WhatsApp",
  draft: "Aguardando envio para análise",
  submitting: "Enviando para análise",
  submitted: "Em análise pela Meta",
  approved: "Aprovado pela Meta",
  rejected: "Não aprovado pela Meta",
  paused: "Pausado pela Meta",
  disabled: "Desativado pela Meta",
  submission_unknown: "Confirmando envio para análise",
};

export interface TemplatesEditorState {
  saved: RecoveryTemplates | null;
  draft: RecoveryTemplatesUpdate | null;
  conflict: boolean;
}

export const EMPTY_TEMPLATES_EDITOR: TemplatesEditorState = { saved: null, draft: null, conflict: false };

export function templateDraft(saved: RecoveryTemplates): RecoveryTemplatesUpdate {
  return { email: { ...saved.email }, whatsapp: { body: saved.whatsapp.body, revision: saved.whatsapp.revision } };
}

function sameContent(a: RecoveryTemplatesUpdate, b: RecoveryTemplatesUpdate): boolean {
  return a.email.subject === b.email.subject && a.email.body === b.email.body && a.whatsapp.body === b.whatsapp.body;
}

export function hasTemplateChanges(state: TemplatesEditorState): boolean {
  return !!state.saved && !!state.draft && !sameContent(state.draft, state.saved);
}

export function receiveTemplates(state: TemplatesEditorState, saved: RecoveryTemplates): TemplatesEditorState {
  if (!state.draft || !state.saved || !hasTemplateChanges(state) || sameContent(state.draft, saved)) {
    return { saved, draft: templateDraft(saved), conflict: false };
  }
  // Status polling may update approval without replacing text being edited.
  return { saved, draft: state.draft, conflict: state.conflict
    || state.draft.whatsapp.revision !== saved.whatsapp.revision
    || !sameContent(state.saved, saved) };
}

export function validateTemplates(draft: RecoveryTemplatesUpdate): string | null {
  if (!draft.email.subject.trim() || !draft.email.body.trim() || !draft.whatsapp.body.trim()) {
    return "Preencha o assunto e as duas mensagens.";
  }
  if (Array.from(draft.email.subject).length > 150 || /[\r\n]/.test(draft.email.subject)) {
    return "O assunto deve ter até 150 caracteres, sem quebras de linha.";
  }
  if (Array.from(draft.email.body).length > 10_000) return "A mensagem de e-mail deve ter até 10.000 caracteres.";
  if (Array.from(draft.whatsapp.body).length > 1_024) return "A mensagem do WhatsApp deve ter até 1.024 caracteres.";
  for (const text of [draft.email.subject, draft.email.body, draft.whatsapp.body]) {
    const rest = text.replace(/\{\{(?:buyerName|storeName|link)\}\}/g, "");
    if (/[{}]/.test(rest)) return "Use somente {{buyerName}}, {{storeName}} e {{link}} como variáveis, com essa grafia.";
  }
  if (!draft.email.body.includes("{{link}}") || !draft.whatsapp.body.includes("{{link}}")) {
    return "Inclua {{link}} nas duas mensagens para o comprador retornar ao carrinho.";
  }
  return null;
}

export type ChannelDraft = RecoveryDraftTone & { subject: string; body: string };
export interface LocalEdit { draft?: ChannelDraft; error?: string; notice?: string }

export function savedChannel(saved: RecoveryTemplates, step: number, channel: RecoveryChannel, edit: LocalEdit = {}) {
  const versions = saved.steps!.find(row => row.step === step)![channel];
  const latest = versions.candidate ?? versions.history.find(v => v.revision === versions.revision) ?? versions.active;
  const original: ChannelDraft = {
    tone: latest?.tone ?? "inherit", expectedRevision: versions.revision,
    ...(latest?.customTone ? { customTone: latest.customTone } : {}),
    body: latest?.body ?? saved[channel].body,
    subject: channel === "email" ? latest?.subject ?? saved.email.subject : "",
  };
  const draft = edit.draft ?? original;
  return { ...edit, draft, original, versions, dirty: !!edit.draft, conflict: draft.expectedRevision !== versions.revision };
}

export function recordVersion(saved: RecoveryTemplates, version: RecoveryTemplateVersion): RecoveryTemplates {
  const { step, channel, revision } = version;
  const active = version.status === "active" || version.status === "approved";
  return { ...saved, steps: saved.steps!.map(row => {
    if (row.step !== step) return row;
    const previous = row[channel];
    return { ...row, [channel]: {
      revision, source: active ? "step" : previous.source,
      active: active ? version : previous.active,
      candidate: active ? null : version,
      history: [version, ...previous.history],
    } };
  }) };
}

export function draftTone({ tone, expectedRevision, customTone }: ChannelDraft) {
  return { tone, expectedRevision, ...(tone === "custom" ? { customTone: customTone?.trim() } : {}) };
}

export function validateStepChannel(channel: RecoveryChannel, draft: ChannelDraft) {
  if (draft.tone === "custom" && (!draft.customTone?.trim() || Array.from(draft.customTone.trim()).length > 200)) {
    return "Descreva o tom personalizado em até 200 caracteres.";
  }
  if (!draft.body.trim()) return "Preencha o texto da mensagem.";
  if (channel === "email") {
    if (!draft.subject.trim()) return "Preencha o assunto do e-mail.";
    if (Array.from(draft.subject).length > 150 || /[\r\n]/.test(draft.subject)) return "O assunto deve ter até 150 caracteres, sem quebras de linha.";
    if (Array.from(draft.body).length > 10_000) return "O e-mail deve ter até 10.000 caracteres.";
  } else if (Array.from(draft.body).length > 1_024) return "A mensagem do WhatsApp deve ter até 1.024 caracteres.";
  if ([draft.body, draft.subject].some(text => /[{}]/.test(text.replace(/\{\{(?:buyerName|storeName|link)\}\}/g, "")))) {
    return "Use somente {{buyerName}}, {{storeName}} e {{link}} como variáveis.";
  }
  if (!draft.body.includes("{{link}}")) return "Inclua {{link}} na mensagem para o comprador retornar ao carrinho.";
  return null;
}

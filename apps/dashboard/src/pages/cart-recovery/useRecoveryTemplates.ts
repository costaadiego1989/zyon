import { useCallback, useEffect, useRef, useState } from "react";
import {
  generateRecoveryStep, restoreRecoveryStep, saveRecoveryStep,
  type RecoveryChannel, type RecoveryStep, type RecoveryStepChanges, type RecoveryStepResults,
  restoreRecoveryTemplate, generateRecoveryTemplates, getRecoveryTemplates, saveRecoveryTemplates, type RecoveryTemplatesUpdate } from "../../api/endpoints/cart-recovery-templates.js";
import { DashboardHttpError } from "../../api/http/error.js";
import {
  draftTone, savedChannel, recordVersion, validateStepChannel, type ChannelDraft, type LocalEdit,
  EMPTY_TEMPLATES_EDITOR, hasTemplateChanges, receiveTemplates, templateDraft, validateTemplates } from "./recovery-templates-model.js";

export function useRecoveryTemplates(apiBaseUrl: string) {
  const [editor, setEditor] = useState(EMPTY_TEMPLATES_EDITOR);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [step, setStep] = useState<RecoveryStep>(0);
  const [edits, setEdits] = useState<Record<string, LocalEdit>>({});
  const generation = useRef(0);
  const busy = useRef<number | null>(null);
  const reading = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (busy.current !== null || reading.current === generation.current) return;
    const current = generation.current;
    reading.current = current;
    try {
      const saved = await getRecoveryTemplates(apiBaseUrl);
      if (current !== generation.current) return;
      if (saved.steps && ![0, 1, 2].every(id => saved.steps!.some(row => row.step === id))) {
        throw new Error("incomplete_recovery_steps");
      }
      setEditor((state) => receiveTemplates(state, saved));
      setError(null);
    } catch {
      if (current === generation.current) setError("Não foi possível atualizar o estado. Suas alterações continuam aqui; tentaremos novamente automaticamente.");
    } finally {
      if (reading.current === current) reading.current = null;
      if (current === generation.current) setLoading(false);
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    generation.current += 1;
    busy.current = null;
    setEditor(EMPTY_TEMPLATES_EDITOR);
    setStep(0);
    setEdits({});
    setLoading(true);
    setSaving(false);
    setGenerating(false);
    setError(null);
    setNotice(null);
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 15_000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [refresh]);

  const edit = (draft: RecoveryTemplatesUpdate) => {
    if (busy.current !== null) return;
    setEditor((state) => ({ ...state, draft }));
    setNotice(null);
  };

  const save = async () => {
    if (!editor.draft || busy.current !== null || editor.conflict || !hasTemplateChanges(editor)) return;
    const validation = validateTemplates(editor.draft);
    if (validation) { setError(validation); return; }
    const current = ++generation.current; // Ignore a GET started before this save.
    busy.current = current;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveRecoveryTemplates(apiBaseUrl, editor.draft);
      if (current !== generation.current) return;
      setEditor({ saved, draft: templateDraft(saved), conflict: false });
      setNotice(saved.whatsappConnected
        ? "Mensagens salvas. Acompanhe o estado da análise do WhatsApp acima."
        : "Mensagens salvas. O e-mail depende de contato autorizado e serviço de envio configurado. A análise do WhatsApp começa após conectar a conta da loja.");
    } catch (cause) {
      if (current !== generation.current) return;
      if (cause instanceof DashboardHttpError && cause.status === 409 && cause.responseBody.includes("template_submission_in_progress")) {
        setError("O envio para análise está em andamento. Seu texto foi preservado; aguarde a atualização do estado e tente salvar novamente.");
      } else if (cause instanceof DashboardHttpError && cause.status === 409) {
        setEditor((state) => ({ ...state, conflict: true }));
        setError("A versão salva mudou em outra sessão. Atualize o estado e compare os textos antes de continuar.");
        try {
          const saved = await getRecoveryTemplates(apiBaseUrl);
          if (current === generation.current) setEditor((state) => receiveTemplates(state, saved));
        } catch {
          // Keep the draft and conflict visible until the next successful refresh.
        }
      } else {
        setError("Não foi possível confirmar o salvamento. Seu texto foi preservado; atualize o estado antes de tentar novamente.");
      }
    } finally {
      if (busy.current === current) busy.current = null;
      if (current === generation.current) setSaving(false);
    }
  };

  const generate = async () => {
    if (!editor.saved || !editor.draft || busy.current !== null || editor.conflict || hasTemplateChanges(editor)) return;
    const current = ++generation.current;
    busy.current = current;
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const result = await generateRecoveryTemplates(apiBaseUrl);
      if (current !== generation.current) return;
      const draft = { email: result.email, whatsapp: { body: result.whatsapp.body, revision: editor.saved.whatsapp.revision } };
      if (result.source !== "ai" || validateTemplates(draft)) throw new Error("invalid_generated_templates");
      setEditor((state) => ({ ...state, draft }));
      setNotice("Rascunhos gerados com IA. Revise os textos e salve para aplicar. A aprovação do WhatsApp é feita pela Meta.");
    } catch (cause) {
      if (current !== generation.current) return;
      setError(cause instanceof DashboardHttpError && cause.status === 429
        ? "Aguarde um minuto antes de gerar novas mensagens. Os textos atuais foram preservados."
        : "Não foi possível gerar as mensagens com IA agora. Seus textos foram preservados; tente novamente em instantes.");
    } finally {
      if (busy.current === current) busy.current = null;
      if (current === generation.current) setGenerating(false);
    }
  };

  const restore = async (revision: number) => {
    if (!editor.saved || busy.current !== null || hasTemplateChanges(editor) || editor.conflict) return;
    const current = ++generation.current;
    busy.current = current;
    setSaving(true);
    setError(null);
    try {
      const saved = await restoreRecoveryTemplate(apiBaseUrl, revision, editor.saved.whatsapp.revision);
      if (current !== generation.current) return;
      setEditor({ saved, draft: templateDraft(saved), conflict: false });
      setNotice("Versão restaurada após confirmação da Meta.");
    } catch {
      if (current === generation.current) setError("Não foi possível restaurar. A versão precisa continuar aprovada na conta conectada. Seu texto foi preservado.");
    } finally {
      if (busy.current === current) busy.current = null;
      if (current === generation.current) setSaving(false);
    }
  };

  const discard = () => {
    if (busy.current !== null) return;
    setEditor((state) => state.saved ? { saved: state.saved, draft: templateDraft(state.saved), conflict: false } : state);
    setError(null);
    setNotice(null);
  };

  const key = (channel: RecoveryChannel) => step + ":" + channel;
  const stage = editor.saved?.steps ? {
    step,
    email: savedChannel(editor.saved, step, "email", edits[key("email")]),
    whatsapp: savedChannel(editor.saved, step, "whatsapp", edits[key("whatsapp")]),
  } : null;

  function invalidateSuggestion() {
    if (busy.current !== null) {
      generation.current++;
      busy.current = null;
      setGenerating(false);
    }
    setNotice(null);
  }

  function selectStep(next: RecoveryStep) {
    if (!stage || saving || next === step) return;
    invalidateSuggestion();
    setStep(next);
  }

  function editStep(channel: RecoveryChannel, patch: Partial<ChannelDraft>) {
    if (!stage || saving) return;
    invalidateSuggestion();
    setEdits(state => {
      const original = stage[channel].original;
      const draft = { ...state[key(channel)]?.draft ?? original, ...patch };
      if (draft.tone !== "custom") delete draft.customTone;
      const unchanged = draft.tone === original.tone && draft.customTone === original.customTone &&
        draft.body === original.body && draft.subject === original.subject;
      return { ...state, [key(channel)]: unchanged ? {} : { draft } };
    });
  }

  function discardStep(channel: RecoveryChannel) {
    if (saving) return;
    invalidateSuggestion();
    setEdits(state => ({ ...state, [key(channel)]: {} }));
  }

  async function generateStep() {
    if (!stage || busy.current !== null || stage.email.conflict || stage.whatsapp.conflict) return;
    const current = ++generation.current;
    busy.current = current;
    setGenerating(true);
    setNotice(null);
    setError(null);
    try {
      const result = await generateRecoveryStep(apiBaseUrl, step, {
        email: draftTone(stage.email.draft), whatsapp: draftTone(stage.whatsapp.draft),
      });
      if (current !== generation.current) return;
      const email = { ...stage.email.draft, ...result.email };
      const whatsapp = { ...stage.whatsapp.draft, body: result.whatsapp.body };
      if (validateStepChannel("email", email) || validateStepChannel("whatsapp", whatsapp)) throw new Error("invalid_generated_templates");
      setEdits(state => ({ ...state, [key("email")]: { draft: email }, [key("whatsapp")]: { draft: whatsapp } }));
      setNotice("Rascunhos gerados com IA. Revise os textos antes de salvar.");
    } catch (cause) {
      if (current !== generation.current) return;
      if (cause instanceof DashboardHttpError && cause.status === 409) {
        busy.current = null;
        await refresh();
        if (current === generation.current) setError("A configuração mudou. Revise a etapa e gere as mensagens novamente.");
      } else {
        setError(cause instanceof DashboardHttpError && cause.status === 429
          ? "Aguarde um minuto antes de gerar novas mensagens."
          : "Não foi possível gerar as mensagens. Seus textos foram preservados.");
      }
    } finally {
      if (busy.current === current) busy.current = null;
      if (current === generation.current) setGenerating(false);
    }
  }

  async function writeStep(channels: RecoveryChannel[], execute: () => Promise<RecoveryStepResults>, restoring = false) {
    const current = ++generation.current;
    busy.current = current;
    setSaving(true);
    setNotice(null);
    setError(null);
    let conflict = false;
    try {
      const results = await execute();
      if (current !== generation.current) return;
      const changes: Record<string, LocalEdit> = {};
      for (const channel of channels) {
        const result = results[channel];
        if (result?.ok) {
          const { version } = result;
          setEditor(state => ({ ...state, saved: recordVersion(state.saved!, version) }));
          changes[key(channel)] = { notice: restoring ? "Versão restaurada." : "Versão " + version.revision + " salva." };
        } else {
          const changed = result?.error instanceof DashboardHttpError && result.error.status === 409;
          conflict ||= changed;
          changes[key(channel)] = { draft: edits[key(channel)]?.draft, error: changed
            ? "A versão mudou. Compare com o texto salvo antes de continuar."
            : restoring ? "Não foi possível restaurar essa versão. Confira a aprovação e a conta conectada."
              : "Não foi possível confirmar o salvamento. Seu rascunho foi preservado." };
        }
      }
      setEdits(state => ({ ...state, ...changes }));
    } finally {
      if (busy.current === current) busy.current = null;
      if (current === generation.current) {
        setSaving(false);
        if (conflict) await refresh();
      }
    }
  }

  async function saveStep() {
    if (!stage || busy.current !== null) return;
    const channels = (["email", "whatsapp"] as const).filter(channel => stage[channel].dirty);
    if (!channels.length || channels.some(channel => stage[channel].conflict || validateStepChannel(channel, stage[channel].draft))) return;
    const changes: RecoveryStepChanges = {};
    const { email, whatsapp } = stage;
    if (email.dirty) changes.email = { ...draftTone(email.draft), subject: email.draft.subject, body: email.draft.body };
    if (whatsapp.dirty) changes.whatsapp = { ...draftTone(whatsapp.draft), body: whatsapp.draft.body };
    await writeStep(channels, () => saveRecoveryStep(apiBaseUrl, step, changes));
  }

  async function restoreStep(channel: RecoveryChannel, versionId: string) {
    if (!stage || busy.current !== null || stage[channel].dirty) return;
    const { revision: expectedRevision, history } = stage[channel].versions;
    if (!history.some(v => v.id === versionId && (channel === "email" || v.status === "approved"))) return;
    await writeStep([channel], async () => {
      try {
        const version = await restoreRecoveryStep(apiBaseUrl, { step, channel, versionId, expectedRevision });
        return { [channel]: { ok: true, version } };
      } catch (error) { return { [channel]: { ok: false, error } }; }
    }, true);
  }

  return {
    restore, ...editor, loading, saving, generating, error, notice, edit, save, generate, refresh, discard,
    dirty: stage ? Object.values(edits).some(item => item.draft) : hasTemplateChanges(editor),
    stage, selectStep, editStep, discardStep, saveStep, generateStep, restoreStep,
  };
}

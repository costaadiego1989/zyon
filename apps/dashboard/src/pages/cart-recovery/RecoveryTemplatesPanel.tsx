import { useUnsavedChanges } from "../../components/UnsavedChanges.js";
import { messageRejectionReason } from "../post-sale/template-status.js";
import React, { useId } from "react";
import { CheckCircle2, Mail, MessageCircle, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "../../components/Button.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { FormField, FormTextarea, FormSelect } from "../../components/FormField.js";
import type { IdleTone } from "@zyon/shared-types";
import type { RecoveryChannel, RecoveryTemplateVersion } from "../../api/endpoints/cart-recovery-templates.js";
import { TEMPLATE_STATUS_LABELS, validateStepChannel, validateTemplates } from "./recovery-templates-model.js";
import { useRecoveryTemplates } from "./useRecoveryTemplates.js";

export function RecoveryTemplatesPanel({ apiBaseUrl }: { apiBaseUrl: string }) {
  const vm = useRecoveryTemplates(apiBaseUrl);
  const id = useId();
  const validation = vm.draft ? validateTemplates(vm.draft) : null;
  const whatsappChanged = !!vm.draft && !!vm.saved && vm.draft.whatsapp.body !== vm.saved.whatsapp.body;
  const busy = vm.saving || vm.generating;
  useUnsavedChanges(vm.dirty, busy);
  if (vm.stage) return <StepEditor vm={vm} />;
  const rejection = messageRejectionReason(vm.saved?.whatsapp.status, vm.saved?.whatsapp.rejectionReason);

  return (
    <section className="panel recovery-templates" aria-label="Mensagens de recuperação" aria-busy={vm.loading || busy}>
      <SectionHeader title="Mensagens de recuperação" subtitle="Personalize o convite para retomar a compra, com a identidade da sua loja." />

      {vm.loading && <div role="status" className="recovery-loading">
        <div className="recovery-loading-line" />
        <div className="recovery-loading-line" />
        Carregando suas mensagens…
      </div>}
      {vm.error && <p role="alert" className="recovery-feedback recovery-feedback--error">{vm.error}</p>}
      {!vm.saved && !vm.loading && <Button variant="outline" onClick={() => { void vm.refresh(); }}>Tentar novamente</Button>}

      {vm.saved && vm.draft && <>
        <div className="recovery-ai-tools">
          <div>
            <h3>Um ponto de partida com IA</h3>
            <p>A IA cria rascunhos seguindo as diretrizes de templates da Meta. Revise antes de salvar: a aprovação final do WhatsApp depende da Meta.</p>
          </div>
          <Button variant="outline" loading={vm.generating} disabled={busy || vm.dirty || vm.conflict} onClick={() => { void vm.generate(); }}>
            <span className="recovery-button-label"><Sparkles size={16} aria-hidden="true" /> Gerar mensagens com IA</span>
          </Button>
        </div>
        {vm.dirty && <p className="recovery-help">Salve ou descarte as alterações antes de gerar outro rascunho.</p>}

        <div className="recovery-channel-status">
          <div role="status" aria-live="polite">
            <strong className="recovery-status-label">
              {vm.saved.effectiveChannel === "whatsapp_template" && <CheckCircle2 size={16} aria-hidden="true" />}
              {TEMPLATE_STATUS_LABELS[vm.saved.whatsapp.status] ?? "Estado do WhatsApp indisponível"}
            </strong>
            <p>{vm.saved.effectiveChannel === "whatsapp_template"
              ? "A recuperação pode usar o WhatsApp com a mensagem aprovada."
              : "O e-mail é a alternativa quando houver contato autorizado e serviço de envio configurado."}</p>
            {rejection && (
              <p className="recovery-rejection">Motivo informado: {rejection}</p>
            )}
          </div>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void vm.refresh(); }}>
            <span className="recovery-button-label"><RefreshCw size={14} aria-hidden="true" /> Atualizar estado</span>
          </Button>
        </div>

        <form onSubmit={(event) => { event.preventDefault(); void vm.save(); }}>
          <div className="recovery-message-editors">
            <fieldset disabled={busy}>
              <legend><Mail size={18} aria-hidden="true" /> E-mail</legend>
              <p className="recovery-channel-description">Não depende de aprovação da Meta. Exige contato autorizado e serviço de e-mail configurado.</p>
              <FormField label="Assunto do e-mail" value={vm.draft.email.subject} hint="Até 150 caracteres. Identifique o convite para retomar a compra."
                onChange={subject => vm.edit({ ...vm.draft!, email: { ...vm.draft!.email, subject } })} />
              <FormTextarea label="Mensagem de e-mail" rows={9} value={vm.draft.email.body}
                hint="Mantenha {{link}} para o comprador retornar ao carrinho."
                onChange={body => vm.edit({ ...vm.draft!, email: { ...vm.draft!.email, body } })} />
            </fieldset>
            <fieldset disabled={busy}>
              <legend><MessageCircle size={18} aria-hidden="true" /> WhatsApp</legend>
              <p className="recovery-channel-description">Alterar o texto exige uma nova análise. O envio começa com a conta da loja conectada e o modelo aprovado.</p>
              <FormTextarea label="Mensagem para aprovação" rows={13} value={vm.draft.whatsapp.body}
                hint="Mantenha {{link}}. O texto pode ter até 1.024 caracteres."
                onChange={body => vm.edit({ ...vm.draft!, whatsapp: { ...vm.draft!.whatsapp, body } })} />
              <div id={id + "-whatsapp-detail"} className="recovery-field-meta">
                <span>Português (Brasil) · Marketing · Versão {vm.saved.whatsapp.revision}</span>
                <span>{vm.draft.whatsapp.body.length.toLocaleString("pt-BR")} / 1.024</span>
              </div>
            </fieldset>
          </div>

          {!!vm.saved.whatsapp.approvedVersions?.length && <details className="recovery-variables">
            <summary>Restaurar uma versão aprovada</summary>
            <p>A Meta será consultada antes da restauração. Uma versão rejeitada, pausada ou de outra conta não pode ser reativada.</p>
            {vm.saved.whatsapp.approvedVersions.map(version => <div key={version.revision}>
              <p><strong>Versão {version.revision}</strong></p>
              <p className="recovery-saved-copy">{version.body}</p>
              <Button type="button" variant="outline" disabled={busy || vm.dirty || vm.conflict} onClick={() => { void vm.restore(version.revision); }}>Restaurar versão {version.revision}</Button>
            </div>)}
          </details>}
          <details className="recovery-variables" id={id + "-variables"}>
            <summary>Como personalizar nomes e link do carrinho</summary>
            <p>Use <code>{"{{buyerName}}"}</code> para o comprador, <code>{"{{storeName}}"}</code> para a loja e <code>{"{{link}}"}</code> para o carrinho. Os dados são preenchidos automaticamente ao enviar. Mantenha o link nas duas mensagens.</p>
          </details>
          <p className="recovery-help">Use estas mensagens apenas com compradores que autorizaram esse contato. O estado da análise é atualizado automaticamente.</p>

          {vm.conflict && <div role="alert" className="recovery-feedback">
            <p>Há uma versão mais recente salva. Seu rascunho foi preservado. Copie o texto que deseja manter antes de carregar a versão salva.</p>
            <details>
              <summary>Comparar com a versão salva</summary>
              <p><strong>Assunto:</strong> {vm.saved.email.subject}</p>
              <p className="recovery-saved-copy"><strong>E-mail:</strong>{"\n"}{vm.saved.email.body}</p>
              <p className="recovery-saved-copy"><strong>WhatsApp:</strong>{"\n"}{vm.saved.whatsapp.body}</p>
            </details>
          </div>}
          {vm.dirty && validation && <p role="status" className="recovery-feedback">{validation}</p>}
          {vm.notice && <p role="status" className="recovery-feedback">{vm.notice}</p>}
          <div className="recovery-template-actions">
            <Button type="submit" loading={vm.saving} disabled={busy || !vm.dirty || vm.conflict || !!validation}>
              {whatsappChanged && vm.saved.whatsappConnected ? "Salvar e enviar para análise" : "Salvar mensagens"}
            </Button>
            {(vm.dirty || vm.conflict) && <Button variant="ghost" disabled={busy} onClick={vm.discard}>
              {vm.conflict ? "Usar versão salva" : "Descartar alterações"}
            </Button>}
            {vm.saved.suggested && <Button variant="ghost" disabled={busy || vm.dirty || vm.conflict} onClick={() => vm.edit({
              email: { ...vm.saved!.suggested!.email },
              whatsapp: { ...vm.saved!.suggested!.whatsapp, revision: vm.saved!.whatsapp.revision },
            })}>Usar texto padrão</Button>}
          </div>
        </form>
      </>}
    </section>
  );
}

type Editor = ReturnType<typeof useRecoveryTemplates>;
const steps = ["Primeiro contato", "Lembrete de 24 horas", "Lembrete de 72 horas"];
const tones: Record<IdleTone, string> = {
  inherit: "Herdar do agente", consultative: "Consultivo", friendly: "Amigável", commercial: "Comercial",
  premium: "Premium", direct: "Direto", technical: "Técnico", custom: "Personalizado",
};
const options = Object.entries(tones).map(([value, label]) => ({ value, label }));

function preview(text: string) {
  return text.replaceAll("{{buyerName}}", "Ana").replaceAll("{{storeName}}", "Casa Aurora")
    .replaceAll("{{link}}", "https://loja.example/carrinho");
}

function versionStatus({ status }: RecoveryTemplateVersion) {
  return status === "active" ? "E-mail validado" : TEMPLATE_STATUS_LABELS[status] ?? "Estado indisponível";
}

function ChannelEditor({ vm, channel }: { vm: Editor; channel: RecoveryChannel }) {
  const state = vm.stage![channel];
  const { versions, draft, dirty, conflict } = state;
  const { active, candidate, history } = versions;
  const whatsapp = channel === "whatsapp";
  const name = whatsapp ? "WhatsApp" : "E-mail";
  const invalid = dirty ? validateStepChannel(channel, draft) : null;
  const toneError = invalid?.includes("tom personalizado") ? invalid : undefined;
  const subjectError = invalid?.includes("assunto") ? invalid : undefined;
  const count = Array.from(draft.body).length.toLocaleString("pt-BR") + " / " + (whatsapp ? "1.024" : "10.000");
  const bodyError = !subjectError && !toneError && invalid ? count + " · " + invalid : undefined;
  const available = !whatsapp || vm.saved!.effectiveChannel === "whatsapp_template";
  const rejection = candidate ? messageRejectionReason(candidate.status, candidate.reason)
    : whatsapp && !active ? messageRejectionReason(vm.saved!.whatsapp.status, vm.saved!.whatsapp.rejectionReason) : null;
  const suggested = vm.saved?.suggested?.[channel];

  return <fieldset disabled={vm.saving}>
    <legend>{whatsapp ? <MessageCircle size={18} /> : <Mail size={18} />} {name}</legend>
    <div className="recovery-version-status" role="status">
      <strong>{active ? "Em uso · Versão " + active.revision : available
        ? "Em uso · Modelo compartilhado" : "Sem modelo aprovado disponível"}</strong>
      {whatsapp && !active && <p>Modelo compartilhado · {TEMPLATE_STATUS_LABELS[vm.saved!.whatsapp.status]}</p>}
      {candidate && <p>Versão {candidate.revision} · {versionStatus(candidate)}</p>}
      {candidate?.reason === "template_account_mismatch" && <p>Esta versão pertence a outra conta do WhatsApp.</p>}
      {rejection && <p>Motivo informado: {rejection}</p>}
      {state.notice && <p>{state.notice}</p>}
    </div>
    <FormSelect label={"Tom do " + (whatsapp ? name : "e-mail")} options={options} value={draft.tone}
      onChange={tone => vm.editStep(channel, { tone: tone as IdleTone })} />
    {draft.tone === "custom" && <FormField label={"Tom personalizado do " + (whatsapp ? name : "e-mail")}
      value={draft.customTone ?? ""} hint="Até 200 caracteres." error={toneError}
      onChange={customTone => vm.editStep(channel, { customTone })} />}
    {!whatsapp && <FormField label="Assunto do e-mail" value={draft.subject} error={subjectError}
      hint={Array.from(draft.subject).length + " / 150"} onChange={subject => vm.editStep(channel, { subject })} />}
    <FormTextarea label={whatsapp ? "Mensagem do WhatsApp" : "Mensagem de e-mail"} value={draft.body}
      rows={whatsapp ? 10 : 7} error={bodyError}
      hint={count + " · Mantenha {{link}} no texto."}
      onChange={body => vm.editStep(channel, { body })} />

    {state.error && <p role="alert" className="recovery-feedback recovery-feedback--error">{state.error}</p>}
    {conflict && <div className="recovery-feedback" role="alert">
      <strong>Outra revisão foi salva. Compare antes de descartar seu texto.</strong>
      {state.original.subject && <p>{state.original.subject}</p>}
      <p className="recovery-saved-copy">{state.original.body}</p>
    </div>}
    {dirty ? <Button variant="ghost" size="sm" onClick={() => vm.discardStep(channel)}>
      {conflict ? "Usar versão salva" : "Descartar alterações de " + name}
    </Button> : suggested && <Button variant="ghost" size="sm" onClick={() => vm.editStep(channel, suggested)}>Usar texto padrão</Button>}

    <details className="recovery-variables">
      <summary>Prévia do {whatsapp ? "WhatsApp" : "e-mail"}</summary>
      {!whatsapp && <p><strong>{preview(draft.subject)}</strong></p>}
      <p className="recovery-message-body">{preview(draft.body)}</p>
      <p>Exemplo com dados fictícios.</p>
    </details>
    <details className="recovery-variables">
      <summary>Histórico do {whatsapp ? "WhatsApp" : "e-mail"} ({history.length})</summary>
      {!history.length && <p>Esta etapa ainda não tem uma versão própria.</p>}
      {whatsapp && history.length > 0 && <p>Antes de restaurar, a Meta confirma se a versão continua aprovada para a conta conectada.</p>}
      {history.map(v => <div key={v.id} className="recovery-version">
        <strong>Versão {v.revision} · {active?.id === v.id ? "Em uso" : versionStatus(v)}</strong>
        <p>{new Date(v.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {v.customTone || tones[v.tone]}</p>
        {v.subject && <p><strong>{v.subject}</strong></p>}
        <p className="recovery-saved-copy">{v.body}</p>
        {v.revision !== versions.revision && (!whatsapp || v.status === "approved") &&
          <Button variant="outline" size="sm" disabled={dirty || vm.generating}
            onClick={() => { void vm.restoreStep(channel, v.id); }}>Restaurar versão {v.revision}</Button>}
      </div>)}
    </details>
  </fieldset>;
}

function StepEditor({ vm }: { vm: Editor }) {
  const stage = vm.stage!;
  const busy = vm.generating || vm.saving;
  const dirty = stage.whatsapp.dirty || stage.email.dirty;
  const conflict = stage.whatsapp.conflict || stage.email.conflict;
  const invalid = (["whatsapp", "email"] as const).some(c => stage[c].dirty && validateStepChannel(c, stage[c].draft));
  const invalidTone = [stage.email, stage.whatsapp].some(({ draft }) => draft.tone === "custom"
    && (!draft.customTone?.trim() || Array.from(draft.customTone.trim()).length > 200));

  return <section className="panel recovery-templates recovery-steps" aria-label="Mensagens de recuperação" aria-busy={busy}>
    <SectionHeader title="Mensagens de recuperação" subtitle="Escolha uma etapa para editar o tom e os textos de cada canal." />
    <div className="recovery-step-picker" role="group" aria-label="Etapa da recuperação">
      {([0, 1, 2] as const).map(step => <button key={step} type="button" aria-pressed={stage.step === step}
        disabled={vm.saving} onClick={() => vm.selectStep(step)}>{steps[step]}</button>)}
    </div>
    <div className="recovery-ai-tools">
      <div>
        <h3>{steps[stage.step]}</h3>
        <p>{stage.step === 0 ? "Convite para retomar a compra após o abandono." :
          "Programado para " + (stage.step === 1 ? "24" : "72") + " horas após o primeiro envio."}</p>
        <p>A IA preenche os dois rascunhos desta etapa. Revise antes de salvar.</p>
      </div>
      <Button variant="outline" loading={vm.generating} disabled={busy || invalidTone || conflict}
        onClick={() => { void vm.generateStep(); }}>
        <span className="recovery-button-label"><Sparkles size={16} aria-hidden="true" /> Gerar mensagens com IA</span>
      </Button>
    </div>
    {vm.error && <p role="alert" className="recovery-feedback recovery-feedback--error">{vm.error}</p>}
    {vm.notice && <p role="status" className="recovery-feedback">{vm.notice}</p>}
    <form onSubmit={event => { event.preventDefault(); void vm.saveStep(); }}>
      <div className="recovery-message-editors" key={stage.step}>
        <ChannelEditor vm={vm} channel="whatsapp" />
        <ChannelEditor vm={vm} channel="email" />
      </div>
      <p className="recovery-help">Use {"{{buyerName}}"} para o comprador, {"{{storeName}}"} para a loja e {"{{link}}"} para voltar ao carrinho.</p>
      <p className="recovery-help">O WhatsApp exige aprovação da Meta. O e-mail depende de contato autorizado e serviço de envio configurado.</p>
      <div className="recovery-template-actions">
        <Button type="submit" loading={vm.saving} disabled={busy || !dirty || conflict || invalid}>
          {stage.whatsapp.dirty && vm.saved?.whatsappConnected ? "Salvar e enviar para análise" : "Salvar mensagens"}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => { void vm.refresh(); }}>
          <span className="recovery-button-label"><RefreshCw size={14} aria-hidden="true" /> Atualizar estado</span>
        </Button>
      </div>
    </form>
  </section>;
}

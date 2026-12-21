import React, { useState } from "react";
import type { CheckoutTriggerName, IdleChannel, IdleTone } from "@zyon/shared-types";
import { TRIGGER_LABELS, TRIGGER_HELP } from "../lib/constants.js";
import { Button } from "../../../components/Button.js";
import { Modal } from "../../../components/Modal.js";
import { FormSelect, FormTextarea } from "../../../components/FormField.js";
import { CouponPicker } from "./CouponPicker.js";
import { NumberField } from "./NumberField.js";
import { validateIdleSeconds } from "../lib/validation.js";

import { DEFAULT_DRAFT, type IdleDraft } from "../lib/draft.js";

const tones: Record<IdleTone, string> = {
  inherit: "Herdar do agente", consultative: "Consultivo", friendly: "Amigável", commercial: "Comercial",
  premium: "Premium", direct: "Direto", technical: "Técnico", custom: "Personalizado",
};
const toneOptions = Object.entries(tones).map(([value, label]) => ({ value, label }));
const channels = { storefront: "Storefront", whatsapp: "WhatsApp" };
type ChannelFields = { mode: "legacy" | "fixed" | "ai"; text: string; tone: IdleTone; customTone: string };

function fields(value: IdleDraft[IdleChannel], previous = ""): ChannelFields {
  return { mode: value.mode, text: value.mode === "fixed" ? value.text : previous,
    tone: value.mode === "ai" ? value.tone : "inherit",
    customTone: value.mode === "ai" && value.tone === "custom" ? value.customTone : "" };
}

function selected({ mode, text, tone, customTone }: ChannelFields): IdleDraft[IdleChannel] {
  if (mode === "legacy") return { mode };
  if (mode === "fixed") return { mode, text: text.trim() };
  return tone === "custom" ? { mode, tone, customTone: customTone.trim() } : { mode, tone };
}

function fieldError({ mode, text, tone, customTone }: ChannelFields) {
  if (mode === "fixed" && (!text.trim() || Array.from(text.trim()).length > 300))
    return "Escreva uma mensagem de 1 a 300 caracteres.";
  if (mode === "ai" && tone === "custom" && (!customTone.trim() || Array.from(customTone.trim()).length > 200))
    return "Descreva o estilo em 1 a 200 caracteres.";
}

export function TriggerEditor({ trigger, idleSeconds = 180, message, couponCode, onSave, onCancel, busy,
  idle = DEFAULT_DRAFT.idle, agent }: {
  idle?: IdleDraft;
  agent?: { tone?: string; persona?: string };
  trigger: CheckoutTriggerName; idleSeconds?: number; message?: string; couponCode?: string;
  onSave: (data: { message?: string; couponCode?: string; idleSeconds?: number; idle?: IdleDraft }) => void;
  onCancel: () => void; busy: boolean;
}) {
  const [draft, setDraft] = useState({ message: message ?? "", couponCode: couponCode ?? "" });
  const [duration, setDuration] = useState(idleSeconds);
  const [choices, setChoices] = useState(() => ({
    storefront: fields(idle.storefront, message), whatsapp: fields(idle.whatsapp),
  }));
  const inherited = [toneOptions.find(opt => opt.value === agent?.tone)?.label ?? agent?.tone, agent?.persona]
    .filter(Boolean).join(" · ");
  const isIdle = trigger === "idle_30_seconds";
  const durationError = isIdle ? validateIdleSeconds(duration) : undefined;
  const invalid = Boolean(durationError || (isIdle && (fieldError(choices.storefront) || fieldError(choices.whatsapp))));
  return <Modal isOpen title={`Configurar sinal: ${TRIGGER_LABELS[trigger]}`} subtitle={TRIGGER_HELP[trigger]} size="md" onClose={() => { if (!busy) onCancel(); }} footer={<>
    <Button variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>
    <Button variant="primary" disabled={busy || invalid} onClick={() => {
      if (!invalid) onSave({
        ...(draft.message !== (message ?? "") ? { message: draft.message } : {}),
        ...(draft.couponCode !== (couponCode ?? "") ? { couponCode: draft.couponCode } : {}),
        ...(isIdle ? { idleSeconds: duration, idle: {
          storefront: selected(choices.storefront), whatsapp: selected(choices.whatsapp),
        } } : {}),
      });
    }}>Aplicar ao rascunho</Button>
  </>}>
    <div className="cfg-editor-content">
      {isIdle ? <>
        <NumberField label="Tempo de inatividade" help="A mesma espera vale para os dois canais. Escolha de 10 a 3.600 segundos."
          value={duration} min={10} max={3600} suffix="s" disabled={busy} required onChange={setDuration} error={durationError} />
        {(["storefront", "whatsapp"] as const).map(channel => {
          const current = choices[channel];
          const update = (patch: Partial<ChannelFields>) => setChoices(previous => ({
            ...previous, [channel]: { ...previous[channel], ...patch },
          }));
          const modes = [{ value: "fixed", label: "Texto fixo" }, { value: "ai", label: "IA contextual" }];
          if (idle[channel].mode === "legacy") modes.unshift({ value: "legacy", label: "Manter configuração atual" });
          const label = channels[channel];
          const legacy = channel === "whatsapp" ? "O WhatsApp usa a mensagem padrão da etapa."
            : message ? `Mensagem atual da vitrine: ${message}` : "A vitrine mantém a ajuda atual conforme a etapa da compra.";
          return <fieldset key={channel} className="cfg-idle-channel">
            <legend>{label}</legend>
            <FormSelect label={`Modo no ${label}`} value={current.mode} disabled={busy} options={modes}
              hint={current.mode === "legacy" ? legacy : undefined} onChange={mode => update({ mode: mode as ChannelFields["mode"] })} />
            {current.mode === "fixed" && <FormTextarea label={`Mensagem no ${label}`} rows={3} disabled={busy}
              placeholder="Posso ajudar na sua escolha?" value={current.text} error={fieldError(current)}
              hint={`${Array.from(current.text.trim()).length}/300 caracteres`} onChange={text => update({ text })} />}
            {current.mode === "ai" && <>
              <FormSelect label={`Tom no ${label}`} options={toneOptions} disabled={busy} value={current.tone}
                hint={current.tone === "inherit" ? inherited || "Usa a identidade atual do agente." : undefined}
                onChange={tone => update({ tone: tone as IdleTone })} />
              {current.tone === "custom" && <FormTextarea label={`Estilo no ${label}`} disabled={busy}
                rows={2} placeholder="Seja breve e ajude a comparar as opções." value={current.customTone}
                hint={`${Array.from(current.customTone.trim()).length}/200 caracteres`} error={fieldError(current)}
                onChange={customTone => update({ customTone })} />}
            </>}
          </fieldset>;
        })}
      </> : <>
      <FormTextarea label={trigger === "payment_failed" ? "Mensagem em caso de pagamento recusado" : "Mensagem do agente"} hint={`${draft.message.length}/300 caracteres. Texto enviado quando este sinal é acionado.`} rows={4} maxLength={300} disabled={busy} value={draft.message} placeholder={trigger === "payment_failed" ? "Ex.: O pagamento foi recusado. Você pode tentar outro cartão ou pagar por Pix." : "Ex.: Posso ajudar a escolher o melhor frete?"} onChange={message => setDraft({ ...draft, message })} />
      <CouponPicker label="Cupom vinculado (opcional)" value={draft.couponCode} onChange={code => setDraft({ ...draft, couponCode: code })} disabled={busy} />
      </>}
      <p className="cfg-help">Depois de aplicar, use “Salvar configurações” na página de Checkout para publicar as alterações.</p>
    </div>
  </Modal>;
}

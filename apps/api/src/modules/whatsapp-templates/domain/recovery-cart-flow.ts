import { RECOVERY_CTA, RECOVERY_FLOW_TOKEN } from "../../../shared/whatsapp/recovery-cart-flow.js";
import { prepareRecoveryWhatsApp, RECOVERY_TEMPLATE_DEFAULTS } from "./recovery-template-content.js";

export type RecoveryFlowModel = {
  name: string; flowId: string; text: string; image: boolean; slots: string[];
};
export type RecoveryCartButton = RecoveryFlowModel & {
  summary: string; subtotal: string; token: string; mediaId?: string;
};
type Button = { type?: string; text?: string; flow_id?: string | number; flow_action?: string; navigate_screen?: string };
type Candidate = { name?: string; category?: string; language?: string; status?: string;
  components?: Array<{ type: string; format?: string; text?: string; buttons?: Button[] }> };

const standard = prepareRecoveryWhatsApp(RECOVERY_TEMPLATE_DEFAULTS.whatsapp.body);

// Never rewrite custom offers. Only remove a standalone link from a custom
// template when no surrounding copy refers to it. Preserve repeated slots.
export function recoveryFlowModel(base: string, body: string, link: string, flowId: string, image: boolean): RecoveryFlowModel | undefined {
  if (!/^[a-z0-9_]{1,485}$/.test(base) || !/^\d+$/.test(flowId) || !/^[1-9]\d*$/.test(link)) return;
  const placeholder = "{{" + link + "}}";
  if (body.split(placeholder).length !== 2) return;
  let text: string;
  if (body === standard.metaBody && standard.variableMap[link] === "link") {
    text = "Olá, {{1}}! Aqui é da {{2}}.\n\nSeus produtos ficaram no carrinho. Toque em *Ver carrinho* para conferir os itens e continuar a compra no WhatsApp.";
  } else {
    const lines = body.split("\n");
    if (!lines.some(line => line.trim() === placeholder) || /\blink\b|https?:|wa\.me|www\./i.test(body)) return;
    text = lines.map(line => line.trim() === placeholder ? "Toque em *Ver carrinho* para conferir os itens." : line).join("\n");
  }
  const slots: string[] = [];
  text = text.replace(/\{\{(\d+)\}\}/g, (_, key) => {
    if (!slots.includes(key)) slots.push(key);
    return "{{" + (slots.indexOf(key) + 1) + "}}";
  });
  if (!text.trim() || text.length > 1024 || slots.includes(link)) return;
  return { name: base + (image ? "_cart_img_v1" : "_cart_v1"), text, flowId, image, slots };
}

export function flowReview(model: RecoveryFlowModel, samples: Record<string,string>, handle?: string) {
  const row = model.slots.map(key => samples[key]);
  if (row.some(item => !item?.trim() || /https?:|wa\.me/i.test(item)) || model.image !== !!handle) throw Error("recovery_flow_review_invalid");
  return { name: model.name, category: "MARKETING", language: "pt_BR", components: [
    ...(handle ? [{ type: "HEADER", format: "IMAGE", example: {header_handle: [handle]} }] : []),
    { type: "BODY", text: model.text, ...(row.length ? {example:{body_text:[row]}} : {}) },
    { type: "BUTTONS", buttons: [{ type: "FLOW", text: RECOVERY_CTA, flow_id: model.flowId, flow_action: "navigate" }] },
  ] };
}

export function matchesFlow(t: Candidate, model: RecoveryFlowModel) {
  const blocks = t.components ?? [];
  const buttons = blocks.find(c => c.type === "BUTTONS")?.buttons;
  const button = buttons?.[0];
  // Graph also returns numeric IDs. Never compare rounded JSON numbers to a stored ID.
  const id = typeof button?.flow_id === "number" && Number.isSafeInteger(button.flow_id)
    ? String(button.flow_id) : button?.flow_id;
  return t.name === model.name && t.status === "APPROVED" && t.language === "pt_BR" && t.category === "MARKETING"
    && blocks.length === (model.image ? 3 : 2) && (!model.image || blocks.some(c => c.type === "HEADER" && c.format === "IMAGE"))
    && blocks.some(c => c.type === "BODY" && c.text === model.text)
    && buttons?.length === 1 && button?.type === "FLOW" && button.text === RECOVERY_CTA
    && id === model.flowId && (button.flow_action === undefined || button.flow_action === "navigate" || button.flow_action === "NAVIGATE")
    && (button.navigate_screen ?? "FIRST_ENTRY_SCREEN") === "FIRST_ENTRY_SCREEN";
}

export function flowComponents(flow: RecoveryCartButton, variables: Record<string,string>) {
  const params = flow.slots.map(key => ({ type: "text", text: variables[key] }));
  if (!RECOVERY_FLOW_TOKEN.test(flow.token) || flow.image !== !!flow.mediaId || (flow.mediaId && !/^\d+$/.test(flow.mediaId))
      || !flow.summary.trim() || flow.summary.length > 1024 || !/^R\$\s[\d.]+,\d{2}$/.test(flow.subtotal)
      || params.some(p => !p.text?.trim() || /https?:|wa\.me/i.test(p.text))) return;
  return [
    ...(flow.mediaId ? [{ type: "header", parameters: [{type:"image",image:{id:flow.mediaId}}] }] : []),
    ...(params.length ? [{type:"body",parameters:params}] : []),
    { type: "button", sub_type: "flow", index: "0", parameters: [{ type: "action",
      action: { flow_token: flow.token, flow_action_data: { items: flow.summary, subtotal: flow.subtotal } } }] },
  ];
}

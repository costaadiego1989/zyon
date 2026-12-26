import type { PaymentIntent } from "../api/checkout-session";
import { checkoutLocale } from "./checkout-totals";

export function pixNeedsVerification(intent: PaymentIntent | null): boolean {
  return intent?.method === "pix" && !intent.pix_recovery &&
    (Boolean(intent.verification) || !["pending", "requires_action"].includes(intent.status));
}

const labels = {
  "pt-BR": {
    secure: "Pagamento seguro", total: "Total a pagar", confirmed: "Pagamento confirmado", order: "Seu pedido está sendo processado.",
    instructions: "Escaneie o QR Code no app do seu banco ou copie o código.",
    waiting: "Aguardando a confirmação do Pix", expires: "Válido até", copy: "Copiar código", copied: "Código copiado",
    manual: "A cópia automática falhou. Selecione e copie o código completo abaixo.",
    code: "Código Pix completo", open: "Abrir página do Pix", check: "Verificar pagamento",
    pending: "O prazo exibido terminou. Vamos verificar se o pagamento foi recebido. Não pague novamente.",
    unknown: "Ainda não foi possível confirmar este Pix. Verifique o pagamento. Se a dúvida continuar, fale com a loja antes de pagar novamente.",
    expired: "Este Pix expirou.", cancelled: "Este Pix foi cancelado.", rejected: "Este Pix foi recusado.",
    retry: "Gerar novo Pix", checking: "Verificando pagamento…", retryBlocked: "Não foi possível retomar o pedido. Verifique o pagamento antes de tentar de novo.",
  },
  "en-US": {
    secure: "Secure payment", total: "Amount due", confirmed: "Payment confirmed", order: "Your order is being processed.",
    instructions: "Scan the QR code in your banking app or copy the code.",
    waiting: "Waiting for Pix confirmation", expires: "Valid until", copy: "Copy code", copied: "Code copied",
    manual: "Automatic copying failed. Select and copy the full code below.",
    code: "Full Pix code", open: "Open Pix page", check: "Check payment",
    pending: "The displayed time has elapsed. We’ll check the payment. Please do not pay again.",
    unknown: "We could not confirm this Pix yet. Check the payment. If in doubt, contact the store before paying again.",
    expired: "This Pix has expired.", cancelled: "This Pix was cancelled.", rejected: "This Pix was declined.",
    retry: "Generate a new Pix", checking: "Checking payment…", retryBlocked: "We could not resume your order. Check the payment before trying again.",
  },
  "es-ES": {
    secure: "Pago seguro", total: "Total a pagar", confirmed: "Pago confirmado", order: "Tu pedido está en proceso.",
    instructions: "Escanea el código QR en la aplicación de tu banco o copia el código.",
    waiting: "Esperando la confirmación del Pix", expires: "Válido hasta", copy: "Copiar código", copied: "Código copiado",
    manual: "No se pudo copiar automáticamente. Selecciona y copia el código completo a continuación.",
    code: "Código Pix completo", open: "Abrir página de Pix", check: "Verificar pago",
    pending: "El plazo indicado terminó. Vamos a verificar el pago. No vuelvas a pagar.",
    unknown: "Aún no pudimos confirmar este Pix. Verifica el pago. Si tienes dudas, consulta con la tienda antes de volver a pagar.",
    expired: "Este Pix venció.", cancelled: "Este Pix fue cancelado.", rejected: "Este Pix fue rechazado.",
    retry: "Generar otro Pix", checking: "Verificando pago…", retryBlocked: "No se pudo reanudar el pedido. Verifica el pago antes de volver a intentarlo.",
  },
};
export function pixLabels(language?: string) {
  return labels[checkoutLocale(language) as keyof typeof labels] ?? labels["pt-BR"];
}

export async function copyPix(code: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(code);
    return true;
  } catch {
    const previous = document.activeElement;
    const field = document.createElement("textarea");
    field.value = code;
    field.readOnly = true;
    field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    try {
      document.body.appendChild(field);
      field.select();
      return document.execCommand("copy") === true;
    } catch {
      return false;
    } finally {
      field.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  }
}

import type { Stripe, StripeCardElement, PaymentIntent } from "@stripe/stripe-js";
import { checkoutLocale } from "./checkout-totals";

const messages = {
  "pt-BR": {
    title: "Cartão de crédito", summary: "Confira o valor antes de concluir o pagamento.",
    details: "Preencha os dados do cartão.", authenticate: "Autorize o pagamento no aplicativo ou na tela do seu banco.",
    confirm: "Confirme o pagamento com o cartão já informado.", declined: "Confira os dados do cartão ou use outro cartão.",
    processing: "Pagamento em processamento. Não pague novamente.", received: "Pagamento recebido. Falta confirmar o pedido.",
    cancelled: "Este pagamento foi cancelado. Escolha outra forma de pagamento.",
    unavailable: "Não foi possível verificar o pagamento. Consulte o status antes de tentar de novo.",
    pay: "Pagar", authorize: "Autorizar no banco", check: "Verificar pagamento", checking: "Verificando pagamento…",
  },
  "en-US": {
    title: "Credit card", summary: "Check the amount before completing payment.",
    details: "Enter your card details.", authenticate: "Authorize the payment in your banking app or on your bank’s screen.",
    confirm: "Confirm payment with the card you provided.", declined: "Check your card details or use a different card.",
    processing: "Payment is processing. Do not pay again.", received: "Payment received. Your order is awaiting confirmation.",
    cancelled: "This payment was cancelled. Choose another payment method.",
    unavailable: "We could not verify payment. Check its status before trying again.",
    pay: "Pay", authorize: "Authorize with bank", check: "Check payment", checking: "Checking payment…",
  },
  "es-ES": {
    title: "Tarjeta de crédito", summary: "Revisa el importe antes de completar el pago.",
    details: "Ingresa los datos de la tarjeta.", authenticate: "Autoriza el pago en la aplicación o en la pantalla de tu banco.",
    confirm: "Confirma el pago con la tarjeta que ingresaste.", declined: "Revisa los datos de la tarjeta o usa otra.",
    processing: "Pago en proceso. No vuelvas a pagar.", received: "Pago recibido. Falta confirmar el pedido.",
    cancelled: "Este pago fue cancelado. Elige otra forma de pago.",
    unavailable: "No se pudo verificar el pago. Consulta el estado antes de intentarlo de nuevo.",
    pay: "Pagar", authorize: "Autorizar con el banco", check: "Verificar pago", checking: "Verificando pago…",
  },
};

export function cardLabels(language?: string) {
  return messages[checkoutLocale(language) as keyof typeof messages] ?? messages["pt-BR"];
}

export function cardStep(intent?: Pick<PaymentIntent, "status" | "payment_method">) {
  switch (intent?.status) {
    case "requires_payment_method": return "details";
    case "requires_action": return "authenticate";
    case "requires_confirmation": return intent.payment_method ? "confirm" : "details";
    case "processing":
    case "requires_capture": return "processing";
    case "succeeded": return "received";
    case "canceled": return "cancelled";
    default: return "unavailable";
  }
}
export type CardStep = ReturnType<typeof cardStep> | "declined";

// Re-read before every action. A check or an out-of-date button cannot submit a payment.
export async function submitCard(stripe: Pick<Stripe, "retrievePaymentIntent" | "confirmCardPayment">,
  secret: string, displayed: CardStep, card: StripeCardElement | null, current: () => boolean): Promise<CardStep> {
  const step = cardStep((await stripe.retrievePaymentIntent(secret)).paymentIntent);
  if (!current() || step !== (displayed === "declined" ? "details" : displayed)) return step;
  if (step !== "details" && step !== "authenticate" && step !== "confirm") return step;
  if (step === "details" && !card) return "details";
  const result = step === "details"
    ? await stripe.confirmCardPayment(secret, { payment_method: { card: card! } })
    : await stripe.confirmCardPayment(secret);
  if (result.error) {
    const after = cardStep(result.error.payment_intent);
    if (after === "details" || result.error.type === "validation_error") return "declined";
    return after;
  }
  return cardStep(result.paymentIntent);
}

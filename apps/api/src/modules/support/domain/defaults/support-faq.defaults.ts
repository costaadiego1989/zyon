import type { SupportFaqItem } from "@zyon/shared-types";

/**
 * Default FAQ items used when a merchant has not configured their own
 * support FAQ in the dashboard support hub. Consumed by the storefront
 * agent (get_faq tool) and the checkout widget_v2 support flow so both
 * surfaces answer common buyer questions even before the merchant sets
 * anything up.
 */
export const DEFAULT_SUPPORT_FAQ: SupportFaqItem[] = [
  {
    id: "default_track",
    question: "Como faço para rastrear meu pedido?",
    answer:
      "Acesse 'Meus Pedidos' ou peça ao assistente para rastrear informando o número do pedido.",
  },
  {
    id: "default_delivery",
    question: "Qual o prazo de entrega?",
    answer:
      "Consulte a cotação atual do seu pedido para confirmar prazo e custo de entrega.",
  },
  {
    id: "default_returns",
    question: "Como solicitar troca ou devolução?",
    answer:
      "Consulte a política publicada pela loja ou envie sua dúvida ao atendimento para confirmar as condições de troca ou devolução.",
  },
  {
    id: "default_payment",
    question: "Quais as formas de pagamento?",
    answer: "Confirme as formas de pagamento nas opções atuais do seu pedido.",
  },
  {
    id: "default_installments",
    question: "Posso parcelar a compra?",
    answer: "Confirme as condições de parcelamento nas opções atuais do seu pedido.",
  },
];

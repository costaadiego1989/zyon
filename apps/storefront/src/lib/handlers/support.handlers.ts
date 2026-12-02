import type { Socket } from "socket.io-client";
import type { FaqItem } from "@/lib/services/support.service";

interface SupportSocketHandlers {
  onMerchantMessage: (content: string, senderName?: string) => void;
  onAgentJoined: (agentName: string) => void;
  onTicketClosed: () => void;
}

export async function connectSupportSocket(
  apiBase: string,
  ticketId: string,
  handlers: SupportSocketHandlers,
): Promise<Socket> {
  const { io } = await import("socket.io-client");
  const socket = io(`${apiBase}/support`, {
    transports: ["websocket", "polling"],
  });

  socket.on("connect", () => {
    socket.emit("join_ticket", { ticketId });
  });

  socket.on(
    "new_message",
    (msg: { senderType: string; content: string; senderName?: string }) => {
      if (msg.senderType === "merchant") {
        handlers.onMerchantMessage(msg.content, msg.senderName);
      }
    },
  );

  socket.on("agent_joined", (data: { agentName: string }) => {
    handlers.onAgentJoined(data.agentName);
  });

  socket.on("ticket_closed", () => {
    handlers.onTicketClosed();
  });

  return socket;
}

export const DEFAULT_FAQ_ITEMS: FaqItem[] = [
  {
    icon: "🚚",
    question: "Prazo de entrega",
    answer: "Consulte a cotação atual do seu pedido para confirmar prazo e custo de entrega.",
  },
  {
    icon: "🔄",
    question: "Política de trocas",
    answer: "Consulte a política publicada pela loja ou envie sua dúvida ao atendimento para confirmar as condições de troca ou devolução.",
  },
  {
    icon: "💳",
    question: "Formas de pagamento",
    answer: "Confirme as formas de pagamento nas opções atuais do seu pedido.",
  },
  {
    icon: "👤",
    question: "Falar com atendente",
    answer: "Envie sua solicitação pelo atendimento para consultar a disponibilidade da equipe.",
  },
];

export const SUPPORT_OUTCOME_UNKNOWN = "Não consegui confirmar o envio ou o encaminhamento agora. Consulte o atendimento antes de tentar novamente.";

export function buildFallbackResponse(
  label: string,
  faqItems: FaqItem[],
): string {
  const match = faqItems.find((item) => item.question === label);
  if (match) return match.answer;
  return SUPPORT_OUTCOME_UNKNOWN;
}

export function hasHandoffFaqItem(items: FaqItem[]): boolean {
  return items.some((i) => i.question === "Falar com atendente");
}

export function enrichFaqItems(items: FaqItem[]): FaqItem[] {
  const withDefaults: FaqItem[] = items.map((it) => ({
    ...it,
    icon: it.icon || "❓",
  }));

  const alreadyHasHandoff = hasHandoffFaqItem(withDefaults);
  if (alreadyHasHandoff) return withDefaults;

  return [
    ...withDefaults,
    {
      icon: "👤",
      question: "Falar com atendente",
      answer: "Envie sua solicitação pelo atendimento para consultar a disponibilidade da equipe.",
    },
  ];
}

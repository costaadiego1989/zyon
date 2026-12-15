import { it, expect } from "vitest";
import { mergeConversationMessages } from "./conversation-reconciliation.js";
import { conversationDeliveryLabel } from "./conversation-actions.js";
import type { ConversationMessage } from "./conversation-types.js";
const message: ConversationMessage = {
  id: "m",
  ticketId: "ticket",
  clientMessageId: "attempt",
  senderType: "merchant",
  createdAt: "2026-12-15T11:00:00Z",
  content: "Olá",
  delivery: { status: "unknown", revision: 1 },
};
it("WPP-07 response and socket with different ids confirm one attempt", () => {
  const confirmed = {
    ...message,
    id: "final",
    delivery: { status: "delivered" as const, revision: 2 },
  };
  const rows = mergeConversationMessages(
    [message],
    [confirmed, message],
    "ticket"
  );
  expect(rows).toEqual([confirmed]);
  expect(conversationDeliveryLabel(rows[0].delivery!.status)).toBe("Entregue");
});
it("WPP-08 repeated uncertain projections preserve a single unconfirmed message", () => {
  const rows = mergeConversationMessages(
    [message],
    [message, message],
    "ticket"
  );
  expect(rows).toEqual([message]);
  expect(conversationDeliveryLabel(rows[0].delivery!.status)).toBe(
    "Envio não confirmado"
  );
});

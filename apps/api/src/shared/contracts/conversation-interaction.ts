/** Server-owned interaction events, not a judgement of assistant wording. */
export const CONVERSATION_INTERACTION_KINDS = ["sales_discovery", "answer"] as const;
export type ConversationInteractionKind = typeof CONVERSATION_INTERACTION_KINDS[number];
export interface NativeConversationHistoryEntry {
  role: "user" | "assistant";
  content: string;
  interactionKind?: ConversationInteractionKind;
}

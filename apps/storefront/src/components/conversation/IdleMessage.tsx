import type { Message } from "@/lib/viewmodels/useConversationViewModel/types";

export function cartAssistance(message?: Message) {
  if (!message?.ephemeral) return undefined;
  return message.idleRevision === undefined ? message.text?.replace(/\*\*/g, "") : message.text;
}

export function IdleMessage({ message }: { message: Message }) {
  return <div style={{ boxShadow: "var(--aacp-neu-message)", padding: "12px 16px", borderRadius: "18px",
    fontSize: "13.5px", lineHeight: 1.55, whiteSpace: "pre-wrap", background: "var(--aacp-card)",
    color: "var(--aacp-fg)", overflowWrap: "anywhere", border: "1px solid var(--aacp-line)" }}>
    {message.text}
  </div>;
}

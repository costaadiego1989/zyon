import type { AuditEvent } from "../api/types.js";
import { actionBadgeCategory } from "./useAuditLogPage.js";

export function auditAuthor(event: Pick<AuditEvent, "actor_type" | "actor_id"> & { actor_name?: string | null }, currentUserId?: string) {
  if (event.actor_type === "service") return "Sistema";
  if (event.actor_name?.trim()) return event.actor_name.trim();
  return event.actor_id && event.actor_id === currentUserId ? "Você" : "Membro da equipe";
}

export function auditAction(event: Pick<AuditEvent, "action" | "metadata">) {
  switch (event.action.toLowerCase()) {
    case "http.put":
    case "http.patch": return "Atualização";
    case "http.delete": return "Exclusão";
    case "http.get": return "Consulta";
    case "http.post": return actionBadgeCategory(event.action, event.metadata) === "constructive" ? "Cadastro" : "Solicitação enviada";
    case "login": return "Entrada na conta";
    case "logout": return "Saída da conta";
    default: return event.action.replace(/[._-]+/g, " ");
  }
}

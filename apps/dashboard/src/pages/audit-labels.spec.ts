import { expect, it } from "vitest";
import { auditAction, auditAuthor } from "./audit-labels.js";

it("distinguishes commands from creation without exposing raw HTTP verbs", () => {
  expect(auditAction({ action: "http.post", metadata: { path: "/coupons" } })).toBe("Cadastro");
  expect(auditAction({ action: "http.post", metadata: { path: "/coupons/preview" } })).toBe("Solicitação enviada");
  expect(auditAction({ action: "http.put", metadata: null })).toBe("Atualização");
});

it("identifies the current user and never substitutes an internal ID for a missing name", () => {
  const event = { actor_type: "human" as const, actor_id: "user-001" };
  expect(auditAuthor(event, "user-001")).toBe("Você");
  expect(auditAuthor(event, "user-002")).toBe("Membro da equipe");
  expect(auditAuthor({ ...event, actor_name: "Maria" })).toBe("Maria");
  expect(auditAuthor({ actor_type: "service", actor_id: null })).toBe("Sistema");
});

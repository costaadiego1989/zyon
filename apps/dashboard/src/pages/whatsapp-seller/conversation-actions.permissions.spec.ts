import { describe, expect, it } from "vitest";
import { conversationActions } from "./conversation-actions.js";
import type { ConversationContext, ConversationDetail } from "./conversation-types.js";

const context: ConversationContext = { merchant_id: "merchant-a", user_id: "operator-a", role: "STAFF" };
const detail: ConversationDetail = {
  ticket: { id: "ticket-a", status: "in_progress", buyerMessage: "Request", createdAt: "2026-11-18T10:00:00Z", updatedAt: "2026-11-18T10:00:00Z" },
  binding: { id: "binding-a", ticketId: "ticket-a", mode: "human", epoch: 2, assignedOperatorId: "operator-a", configId: "config-a", whatsappSessionId: "session-a" },
  channel: { id: "config-a", provider: "META_CLOUD", enabled: true, status: "ACTIVE" }, messages: [], has_more: false, next_cursor: null,
};

describe("T60 command guards explain canonical authority", () => {
  it("only the assigned operator may send or close; an owner cannot override another actor", () => {
    expect(conversationActions(context, detail, true)).toEqual({ claim: false, send: true, close: true });
    expect(conversationActions({ ...context, user_id: "other", role: "OWNER" }, detail, true)).toEqual({ claim: false, send: false, close: false });
  });
  it("offline cannot become sent while canonical close remains available", () => {
    expect(conversationActions(context, detail, false)).toEqual({ claim: false, send: false, close: true });
    expect(conversationActions(context, { ...detail, channel: null }, true)).toEqual({ claim: false, send: false, close: true });
  });
  it("missing/mismatched bindings and terminal cases do not acquire a command grant", () => {
    const none = { claim: false, send: false, close: false };
    expect(conversationActions(context, { ...detail, binding: null }, true)).toEqual(none);
    expect(conversationActions(context, { ...detail, binding: { ...detail.binding!, ticketId: "foreign" } }, true)).toEqual(none);
    expect(conversationActions(context, { ...detail, ticket: { ...detail.ticket, status: "closed" }, binding: { ...detail.binding!, mode: "ai", assignedOperatorId: null } }, true)).toEqual(none);
    expect(conversationActions(context, { ...detail, ticket: { ...detail.ticket, status: "open" }, binding: { ...detail.binding!, mode: "waiting_human", assignedOperatorId: null } }, true)).toEqual({ claim: true, send: false, close: false });
  });
});


// Selected by the unchanged original Proof29; no existing permission test is altered.
import { vi as bootstrapVi } from "vitest";
import { DashboardHttpError as BootstrapHttpError } from "../../api-client.js";
import { resolveStaffProfileConversationContext as resolveBootstrapStaffProfileContext } from "./conversation-bootstrap.js";
import type { ConversationContext as BootstrapConversationContext } from "./conversation-types.js";

describe("successful minimal Staff profile binds the existing restricted conversation host", () => {
  const bootstrapContext: BootstrapConversationContext = { merchant_id: "real-merchant", user_id: "real-operator", role: "STAFF" };
  const profile = { id: bootstrapContext.merchant_id, user_id: bootstrapContext.user_id, role: "STAFF" };
  it("uses only the canonical matching context and returns exactly the three actor fields", async () => {
    const get = bootstrapVi.fn(async () => ({ ...bootstrapContext, privateField: "never-copy-this" }));
    const actual = await resolveBootstrapStaffProfileContext(profile, { getWhatsAppConversationContext: get });
    expect(actual).toEqual(bootstrapContext); expect(Object.keys(actual!).sort()).toEqual(["merchant_id", "role", "user_id"]);
    expect(get).toHaveBeenCalledOnce(); expect(actual).not.toHaveProperty("privateField");
    expect(actual).not.toHaveProperty("businessMode"); expect(actual).not.toHaveProperty("plan");
  });
  it.each([
    ["tenant", { ...bootstrapContext, merchant_id: "foreign-merchant" }],
    ["operator", { ...bootstrapContext, user_id: "foreign-operator" }],
    ["role", { ...bootstrapContext, role: "OWNER" as const }],
  ])("does not install a context with mismatched %s", async (_name, returned) => {
    const get = bootstrapVi.fn(async () => returned);
    expect(await resolveBootstrapStaffProfileContext(profile, { getWhatsAppConversationContext: get })).toBeNull();
    expect(get).toHaveBeenCalledOnce();
  });
  it("refuses missing normalized identity and non-Staff roles before querying context", async () => {
    const get = bootstrapVi.fn(async () => bootstrapContext);
    for (const invalid of [{ ...profile, id: " " }, { ...profile, user_id: "" }, { ...profile, role: "OWNER" }, { ...profile, role: undefined }]) {
      expect(await resolveBootstrapStaffProfileContext(invalid, { getWhatsAppConversationContext: get })).toBeNull();
    }
    expect(get).not.toHaveBeenCalled();
  });
  it("keeps the host closed on actual context rejection or unavailable transport", async () => {
    for (const status of [401, 403, 503]) {
      const get = bootstrapVi.fn(async () => { throw new BootstrapHttpError(status, "{}"); });
      expect(await resolveBootstrapStaffProfileContext(profile, { getWhatsAppConversationContext: get })).toBeNull();
      expect(get).toHaveBeenCalledOnce();
    }
  });
  it("rejects missing or empty canonical identity instead of manufacturing it from the public profile", async () => {
    for (const invalid of [null, { ...bootstrapContext, merchant_id: "" }, { ...bootstrapContext, user_id: " " }]) {
      const get = bootstrapVi.fn(async () => invalid as BootstrapConversationContext);
      expect(await resolveBootstrapStaffProfileContext(profile, { getWhatsAppConversationContext: get })).toBeNull();
      expect(get).toHaveBeenCalledOnce();
    }
  });
});

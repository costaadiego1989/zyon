import type { TestContext } from "node:test";
import { dispatchFixture } from "./recovery-dispatch.js";
import { PrismaCheckoutRepository } from "../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { PrismaRecoveryAttemptRepository } from "../infrastructure/repositories/prisma-recovery-attempt.repository.js";
import { WhatsAppTemplateSenderAdapter } from "../../whatsapp-templates/infrastructure/adapters/whatsapp-template-sender.adapter.js";
import { SendWhatsAppMessageUseCase } from "../../whatsapp-templates/application/use-cases/send-whatsapp-message.use-case.js";
import { AttemptCartRecoveryUseCase, type AttemptCartRecoveryInput } from "../application/use-cases/attempt-cart-recovery.use-case.js";
import { GenerateRecoveryLinkUseCase } from "../application/use-cases/generate-recovery-link.use-case.js";
import { RecoveryLinkTokenService } from "../domain/recovery-link-token.service.js";
import { RecoveryResumeOriginService } from "../application/services/recovery-resume-origin.service.js";

export async function recoveryFlow(t: TestContext) {
  const fixture = await dispatchFixture(t);
  const { prisma, sql, configs, templates, resolver, meta } = fixture;
  await sql.query(`ALTER TABLE merchants ADD COLUMN store_slug text, ADD COLUMN name text;
    UPDATE merchants SET store_slug = 'casa', name = 'Casa' WHERE id = 'store-a';
    ALTER TABLE whatsapp_sessions ADD COLUMN buyer_phone text, ADD COLUMN buyer_alias text,
    ADD COLUMN checkout_session_id text, ADD COLUMN device_id text, ADD COLUMN current_options jsonb DEFAULT '[]',
    ADD COLUMN previous_options jsonb DEFAULT '[]', ADD COLUMN current_page int DEFAULT 0,
    ADD COLUMN last_activity_at timestamp(3), ADD COLUMN status text DEFAULT 'active',
    ADD COLUMN conversation_state jsonb, ADD COLUMN created_at timestamp(3) DEFAULT now();
    CREATE TABLE payment_intents (id text PRIMARY KEY, merchant_id text, session_id text, status text)`);
  const scope = { merchantId: "store-a", sessionId: "cart-a" };
  const globalUserId = "buyer";
  const start = new Date("2026-12-21T13:00:00Z").getTime();
  const state = { time: start, timeout: false, allowed: new Set(["email", "whatsapp"]), reserved: [] as string[] };
  t.mock.method(Date, "now", () => state.time);
  const now = () => new Date(state.time);
  const lastBuyerActivityAt = new Date(start - 300_000);
  const where = { merchantId_sessionId: scope };
  const items = [{ sku: "sku", quantity: 1 }];
  await prisma.checkoutSession.create({ data: { ...scope, globalUserId, conversationId: scope.sessionId, createdAt: lastBuyerActivityAt,
    updatedAt: lastBuyerActivityAt, abandonmentScore: .8, triggerAgent: true, cart: { items, cart_ref: scope.sessionId } } });
  await prisma.storefrontCart.create({ data: { ...scope, items, expiresAt: new Date(start + 72 * 3600_000) } });
  const sessions = new PrismaCheckoutRepository(prisma);
  const attempts = new PrismaRecoveryAttemptRepository(prisma);
  const tokens = new RecoveryLinkTokenService("synthetic-local-recovery-link-token-key");
  const links = new GenerateRecoveryLinkUseCase(prisma, sessions, tokens, new RecoveryResumeOriginService(prisma, configs));
  const consent = {
    async canContact({ channel }: { channel: string }) { return state.allowed.has(channel); },
    async reserveCommercial({ dispatchKey }: { dispatchKey: string }) { state.reserved.push(dispatchKey); return true; },
  };
  const posts: { template: { name: string; components: { parameters: { text: string }[] }[] } }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    posts.push(JSON.parse(String(init.body)));
    if (state.timeout) throw new Error("timeout");
    return Response.json({ messages: [{ id: "wamid." + posts.length }] });
  });
  const emails: string[] = [];
  const sender = new SendWhatsAppMessageUseCase(templates, new WhatsAppTemplateSenderAdapter(configs, templates, meta, resolver),
    undefined, { async send(request) {
      emails.push(request.html);
      return { status: "sent", messageId: "email." + emails.length };
    } }, configs, prisma, resolver);
  const first = () => new AttemptCartRecoveryUseCase(attempts, { now }, sender, (_url, sessionId, _cart, _embed, merchantId) =>
    links.execute({ merchantId: merchantId!, sessionId }), consent);
  const input: AttemptCartRecoveryInput = { ...scope, globalUserId, lastBuyerActivityAt, buyerPhone: "+5511999991111",
    buyerName: "Ana", buyerEmail: "ana@example.invalid", merchantName: "Casa", abandonmentScore: .8,
    forcedStrategy: { type: "personalized_cross_sell", suggested_skus: [] }, events: ["idle_30_seconds"],
    buyerHistory: { known_buyer: false, discount_sensitivity: "low", recent_skus: [] },
    merchantRules: { allowFreeShipping: false, maxDiscountPercent: 0 } };
  return { ...fixture, first, input, sessions, sender, attempts, tokens, links, posts, emails, consent, scope, where, state, start, now };
}

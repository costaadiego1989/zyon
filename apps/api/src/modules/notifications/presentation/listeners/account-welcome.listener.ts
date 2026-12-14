import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { DOMAIN_EVENT_BUS, type DomainEventBus } from "../../../../shared/events/domain-event-bus.port.js";
import { PRISMA_CROSS_MERCHANT_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "../../domain/ports/email-sender.port.js";
import { renderAccountWelcomeEmail } from "../../infrastructure/templates/account-welcome.template.js";
import { emailHttpsLink } from "../../../../shared/email/transactional-email.js";
@Injectable()
export class AccountWelcomeListener implements OnModuleInit {
  constructor(@Inject(DOMAIN_EVENT_BUS) private readonly bus: DomainEventBus,
    @Inject(PRISMA_CROSS_MERCHANT_CLIENT) private readonly prisma: PrismaClient,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort) {}
  onModuleInit(): void {
    this.bus.subscribe("account.welcome.requested", async event => {
      const p = event.payload as { audience?: unknown; accountId?: unknown; merchantId?: unknown };
      if (!["buyer", "merchant"].includes(String(p?.audience)) || typeof p?.accountId !== "string" || !event.eventId ||
        (p.merchantId !== undefined ? typeof p.merchantId !== "string" || event.merchantId !== p.merchantId : event.merchantId !== "platform")) throw new Error("account_welcome_event_invalid");
      const merchant = p.audience === "merchant";
      const account = merchant ? await this.prisma.merchantUser.findFirst({ where: { id: p.accountId, merchantId: event.merchantId, disabledAt: null } })
        : await this.prisma.buyerAccount.findUnique({ where: { globalUserId: p.accountId } });
      if (!account?.email || account.email.endsWith("@buyer.aacp")) return;
      const store = typeof p.merchantId === "string" ? await this.prisma.merchant.findUnique({ where: { id: p.merchantId }, select: { name: true, storeSlug: true } }) : null;
      const base = merchant ? process.env.DASHBOARD_PUBLIC_URL || process.env.DASHBOARD_URL : process.env.PUBLIC_STOREFRONT_URL || process.env.STOREFRONT_PUBLIC_URL;
      if (!base) throw new Error("account_welcome_url_missing");
      const link = emailHttpsLink(merchant ? new URL("/#onboarding", base).href : store?.storeSlug ? new URL(`/store/${encodeURIComponent(store.storeSlug)}`, base).href : base);
      const name = "displayName" in account && typeof account.displayName === "string" ? account.displayName : undefined;
      const content = renderAccountWelcomeEmail({ audience: merchant ? "merchant" : "buyer", name, merchantName: merchant ? undefined : store?.name, link });
      const result = await this.email.send({ to: account.email, ...content, ...(!merchant && store ? { merchantId: event.merchantId } : {}), requireDelivery: true, idempotencyKey: event.eventId });
      if (!result.messageId || !["sent", "queued"].includes(result.status)) throw new Error("account_welcome_delivery_blocked");
    }, "account.welcome.email.v1");
  }
}

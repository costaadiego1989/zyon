import type { PrismaClient } from "@prisma/client";
import { journeyDigest } from "../../../shared/persistence/journey-event.js";
import { sessionKey } from "../../checkout/domain/services/journey-link.js";
import type { CheckoutSessionRepository } from "../../checkout/domain/ports/checkout-session.repository.port.js";
import type { AttributionSessionBindingPort } from "../domain/types.js";

const valid = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);

export class CheckoutSessionBindingAdapter implements AttributionSessionBindingPort {
  constructor(
    private readonly sessions: Pick<CheckoutSessionRepository, "getSession">,
    private readonly db?: Pick<PrismaClient, "salesJourneyEvent" | "salesJourneyExclusion">
  ) {}

  async parent(merchantId: string, checkoutSessionId: string): Promise<string | null> {
    if (!merchantId || !valid(checkoutSessionId)) return null;
    const session = await this.sessions.getSession(merchantId, checkoutSessionId);
    if (!session || session.merchantId !== merchantId || session.sessionId !== checkoutSessionId
      || session.cart?.source !== "storefront") return null;
    const current = session.cart.cart_ref;
    if (current !== undefined && !valid(current)) return null;

    // A recovery may refresh the commercial snapshot before projection catches
    // up. The immutable start event already contains its original server link.
    const start = await this.db?.salesJourneyEvent.findFirst({
      where: { merchantId, sessionId: checkoutSessionId, sessionKind: "checkout", revision: 0, stage: "checkout_started" },
      orderBy: { sequence: "asc" }, select: { parentKind: true, parentSessionId: true, parentRevision: true }
    });
    if (start?.parentKind && (start.parentKind !== "cart" || start.parentRevision !== 0
      || !valid(start.parentSessionId) || current && current !== start.parentSessionId)) return null;
    const parent = start?.parentSessionId ?? current;
    if (!valid(parent) || parent === checkoutSessionId) return null;
    const hashes = [
      sessionKey({ merchantId, sessionKind: "cart", sessionId: parent, revision: 0 }),
      sessionKey({ merchantId, sessionKind: "checkout", sessionId: checkoutSessionId, revision: 0 }),
    ].map(journeyDigest);
    const erased = await this.db?.salesJourneyExclusion.findFirst({ where: { merchantId, sourceHash: { in: hashes } } });
    return erased ? null : parent;
  }
}

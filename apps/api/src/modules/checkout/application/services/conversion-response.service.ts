import { ConversionEventsService, type ConversionMetadata } from "./conversion-events.service.js";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ConversionAction, ConversionChannel } from "@zyon/shared-types";
import { toCheckoutSession } from "../../domain/services/checkout-session-projection.js";
import type { CheckoutConversionService } from "./checkout-conversion.service.js";
import type { ConversionInput } from "./conversion-snapshot.service.js";

type Scope = { merchantId: string; sessionId: string };
type ResponseInput = Scope &
  Pick<ConversionAction, "offerId" | "revision" | "kind"> & {
    channel: ConversionChannel;
    decision: "accept" | "decline";
  };
type Result = Pick<ResponseInput, "decision" | "revision" | "kind" | "channel"> & {
  totalCents: number;
  discountCents: number;
};
interface Commands {
  identity?(action: ConversionAction): string | undefined;
  lock(tx: Prisma.TransactionClient, merchantId: string, sessionId: string): Promise<void>;
  accept(tx: Prisma.TransactionClient, input: ConversionInput, action: ConversionAction): Promise<void>;
}

export async function conversionCharge(db: Prisma.TransactionClient, scope: Scope) {
  return !!(
    (await db.paymentIntent.findFirst({
      where: { ...scope, status: { notIn: ["failed", "cancelled"] } },
      select: { id: true },
    })) || (await db.completedOrder.findFirst({ where: scope, select: { id: true } }))
  );
}

export class ConversionResponseService {
  constructor(
    private readonly db: PrismaClient,
    private readonly evaluator: Pick<CheckoutConversionService, "evaluate">,
    private readonly commands: Commands
  ) {}

  async respond({
    merchantId,
    sessionId,
    offerId,
    revision,
    channel,
    decision,
    kind,
  }: ResponseInput): Promise<Result> {
    const scope = { merchantId, sessionId };
    const where = { merchantId_sessionId: scope };
    const key = { ...scope, offerId };
    const replay = async (tx: Prisma.TransactionClient) => {
      const prior = await tx.checkoutConversionDecision.findUnique({
        where: { merchantId_sessionId_offerId: key },
      });
      if (!prior) return;
      const result = prior.result as Result;
      if (
        result.decision !== decision ||
        result.revision !== revision ||
        result.kind !== kind ||
        result.channel !== channel
      )
        throw new ConflictException("conversion_conflict");
      const { totalCents, discountCents } = result;
      return { decision, revision, kind, channel, totalCents, discountCents };
    };
    const prior = await replay(this.db);
    if (prior) return prior;
    const row = await this.db.checkoutSession.findUnique({ where });
    if (!row) throw new NotFoundException("checkout_session_not_found");
    const { cart, shipping, paymentMethod } = toCheckoutSession(row);
    const input = { ...scope, cart, shipping, paymentMethod, channel, revision };
    // Pricing reads may take their own locks. Compare the version again under the writer lock.
    const view = String(row.version) === revision ? await this.evaluator.evaluate(input) : undefined;
    const action = view?.action;
    let attribution: ConversionMetadata | undefined;
    const response = await this.db.$transaction(async (tx) => {
      await this.commands.lock(tx, merchantId, sessionId);
      await tx.$queryRaw`SELECT id FROM checkout_sessions WHERE merchant_id=${merchantId} AND session_id=${sessionId} FOR UPDATE`;
      const duplicate = await replay(tx);
      if (duplicate) return duplicate;
      const current = await tx.checkoutSession.findUnique({ where });
      if (
        !current ||
        String(current.version) !== revision ||
        !action ||
        action.offerId !== offerId ||
        action.kind !== kind ||
        action.revision !== revision ||
        (action.expiresAt !== undefined && !(Date.parse(action.expiresAt) > Date.now()))
      )
        throw new ConflictException("conversion_stale");
      if (await conversionCharge(tx, scope)) throw new ConflictException("conversion_charge");
      if (decision === "accept") await this.commands.accept(tx, input, action);
      const next = toCheckoutSession(await tx.checkoutSession.findUniqueOrThrow({ where }));
      const result = {
        decision,
        revision,
        channel,
        kind,
        totalCents: Math.round(next.cart.total * 100),
        discountCents: Math.round((next.cart.currentDiscount ?? 0) * 100),
      };
      const line =
        decision === "accept" &&
        action.kind === "complement" &&
        action.variantId &&
        !cart.items.some((i) => i.variantId === action.variantId)
          ? next.cart.items.find((i) => i.variantId === action.variantId)
          : undefined;
      attribution = {
        offerId,
        feature: kind,
        channel,
        strategy: view!.strategy,
        stage: paymentMethod ? "payment" : shipping ? "shipping" : "cart",
        ...(line && {
          variantId: line.variantId,
          quantity: Math.min(1, line.quantity),
          unitPriceCents: Math.round(line.price * 100),
        }),
      };
      await tx.checkoutConversionDecision.create({
        data: {
          ...key,
          decision: decision === "accept" ? "accepted" : "declined",
          result: {
            ...result,
            attribution,
            ...(this.commands.identity ? { identity: this.commands.identity(action) } : {}),
          },
        },
      });
      return result;
    });
    if (attribution)
      await new ConversionEventsService(this.db).record(
        scope,
        decision === "accept" ? "conversion_accepted" : "conversion_declined",
        attribution
      );
    return response;
  }
}

import { ConflictException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { PAYMENT_REPOSITORY, type PaymentRepository } from "../domain/ports/payment-repository.port.js";
import { pixRecovery } from "../domain/pix-recovery.js";
import { CancelPaymentIntentUseCase } from "./cancel-payment-intent.use-case.js";
import type { AuthenticatedCheckoutBuyer } from "../../checkout/application/services/trusted-checkout-buyer.js";

@Injectable()
export class CancelCheckoutPaymentUseCase {
  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    private readonly cancellation: CancelPaymentIntentUseCase,
  ) {}

  async execute(merchantId: string, sessionId: string, buyer: AuthenticatedCheckoutBuyer, retryIntentId?: string): Promise<void> {
    if (!this.payments.listForSession) throw new ServiceUnavailableException("checkout_edit_unavailable");
    const intents = await this.payments.listForSession(merchantId, sessionId);
    if (retryIntentId !== undefined) {
      // Retrying a terminal Pix must never cancel another tab's newer attempt.
      const snapshots = intents.map(intent => intent.snapshot());
      if (!snapshots.some(row => row.id === retryIntentId && pixRecovery(row)) ||
          snapshots.some(row => row.merchantId !== merchantId || row.sessionId !== sessionId ||
            !["failed", "cancelled"].includes(row.status))) {
        throw new ConflictException("checkout_payment_retry_unconfirmed");
      }
      return;
    }
    for (const intent of intents) {
      const snapshot = intent.snapshot();
      if (["failed", "cancelled"].includes(snapshot.status)) continue;
      const result = await this.cancellation.execute({ merchantId, sessionId, intentId: snapshot.id,
        idempotencyKey: `edit_${snapshot.id}`, buyer });
      // Editing never treats provider-unknown, unsupported or paid as cancellation.
      if (result.cancellation !== "cancelled" || result.status !== "cancelled") {
        throw new ConflictException("checkout_payment_cancellation_unconfirmed");
      }
    }
  }
}

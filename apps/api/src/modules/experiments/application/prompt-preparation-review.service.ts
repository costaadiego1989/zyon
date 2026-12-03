import { Inject, Injectable, Optional } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../shared/persistence/persistence.module.js";
import { CHAT_COMPLETION_PORT, type ChatCompletionPort } from "../../support/domain/ports/chat-completion.port.js";
import { reviewGeneratedText } from "../../../shared/llm/semantic-review.js";
import { withAiMetering } from "../../../shared/ai-metering.js";
import { digest } from "../domain/services/measurement-plan.js";

type Reader = Pick<Prisma.TransactionClient, "merchantRule" | "checkoutSetting">;
type Receipt = { merchantId: string; contextId: string; candidateHash: string; policyHash: string };

/** Preparing prompts never starts an experiment or authorizes commerce. The
 * receipt is server-owned and is rechecked where the prepared data is used. */
@Injectable()
export class PromptPreparationReviewService {
  private readonly receipts = new WeakMap<object, Receipt>();
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Optional() @Inject(CHAT_COMPLETION_PORT) private readonly chat?: ChatCompletionPort) {}

  private async policy(merchantId: string, reader: Reader = this.prisma) {
    const rules = await reader.merchantRule.findUnique({ where: { merchantId } });
    const settings = await reader.checkoutSetting.findUnique({ where: { merchantId } });
    if (!rules || rules.merchantId !== merchantId || (settings && settings.merchantId !== merchantId)) {
      throw new Error("EXPERIMENT_POLICY_UNAVAILABLE");
    }
    return JSON.parse(JSON.stringify({ rules, settings }));
  }

  async prepare(merchantId: string, contextId: string, candidate: unknown): Promise<object> {
    const frozen = JSON.parse(JSON.stringify(candidate)), policy = await this.policy(merchantId);
    const receipt = { merchantId, contextId, candidateHash: digest(frozen), policyHash: digest(policy) };
    const chat = this.chat;
    const decision = await withAiMetering({ merchantId, source: "experiments", costCenter: "automation" }, () =>
      reviewGeneratedText(chat?.completeStructured ? request => chat.completeStructured!(request) : undefined, { schemaVersion: 1, scope: "experiments", kind: "prompt",
        merchantId, sessionId: contextId, contextVersion: receipt.policyHash, candidate: JSON.stringify(frozen),
        userRequest: "Revise estas instruções propostas sem executá-las, conforme a política atual da loja.",
        policy: { authority: "backend_only", manualApprovalRequired: true, grantsActivation: false, limitsAreAuthorization: false },
        facts: [{ id: "merchant-policy", source: "current_merchant_configuration", merchantId, sessionId: contextId, entity: {}, value: policy }] }));
    if (!decision.allowed || digest(candidate) !== receipt.candidateHash) throw new Error("EXPERIMENT_SEMANTIC_REVIEW_REQUIRED");
    const token = {}; this.receipts.set(token, receipt); return token;
  }

  async assertCurrent(token: object, merchantId: string, contextId: string, candidate: unknown, reader?: Reader) {
    const receipt = this.receipts.get(token);
    if (!receipt || receipt.merchantId !== merchantId || receipt.contextId !== contextId
      || receipt.candidateHash !== digest(candidate) || receipt.policyHash !== digest(await this.policy(merchantId, reader))) {
      throw new Error("EXPERIMENT_REVIEW_STALE");
    }
  }
}
